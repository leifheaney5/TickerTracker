import datetime as dt
import json
from unittest.mock import Mock

import pytest
import requests
import resend
from resend.exceptions import ResendError

from services import price_alert_delivery as delivery


_HOOK_PATH = "/api/webhooks/100000000000000001/" + "a" * 48
_MESSAGE_ID = "100000000000000002"


@pytest.fixture
def event():
    return {
        "kind": "stock",
        "symbol": "NBIS",
        "rule_type": "buy",
        "price": 79.95,
        "threshold": 80.0,
        "observed_at": dt.datetime(2026, 11, 30, 15, 42, tzinfo=dt.timezone.utc),
        "change_pct": None,
        "direction": "down",
        "previous_close": None,
    }


@pytest.fixture
def discord_connection(monkeypatch):
    monkeypatch.setenv("DISCORD_PRICE_ALERT_WEBHOOK_URL", "https://discord.com" + _HOOK_PATH)
    connection = Mock()
    factory = Mock(return_value=connection)
    monkeypatch.setattr(delivery, "HTTPSConnection", factory)
    return factory, connection


def test_email_alert_subject_price_comparison_and_links(monkeypatch, event):
    monkeypatch.setenv("RESEND_API_KEY", "test")
    monkeypatch.setenv("MAIL_FROM", "Ticker Tracker <test@example.com>")
    send = Mock(return_value={"id": "email-id"})
    monkeypatch.setattr(resend.Emails, "send", send)

    assert delivery.deliver_email(event, "reader@example.com", "23") == "email-id"

    payload = send.call_args.args[0]
    assert payload["subject"] == "Ticker Tracker · NBIS buy target reached"
    assert payload["to"] == ["reader@example.com"]
    assert payload["tags"] == [{"name": "price_alert_delivery", "value": "23"}]
    assert "At or below $80.00" in payload["html"]
    assert "Observed price: $79.95" in payload["text"]
    assert "https://tickertracker.info/ticker/NBIS" in payload["html"]
    assert "https://tickertracker.info/alerts" in payload["text"]


def test_resend_errors_use_safe_delivery_statuses(monkeypatch, event):
    monkeypatch.setenv("RESEND_API_KEY", "test")
    send = Mock(side_effect=ResendError(429, "rate_limit", "provider details", ""))
    monkeypatch.setattr(resend.Emails, "send", send)
    with pytest.raises(delivery.DeliveryError) as failure:
        delivery.deliver_email(event, "reader@example.com", "23")
    assert failure.value.retryable and not failure.value.unknown
    assert "provider details" not in str(failure.value)

    send.side_effect = requests.ReadTimeout("provider details")
    with pytest.raises(delivery.DeliveryError) as failure:
        delivery.deliver_email(event, "reader@example.com", "23")
    assert failure.value.unknown and not failure.value.retryable
    assert "provider details" not in str(failure.value)


def test_discord_mover_embed_confirmed_and_mentions_disabled(discord_connection, event):
    factory, connection = discord_connection
    response = connection.getresponse.return_value
    response.status = 200
    response.read.return_value = json.dumps({"id": _MESSAGE_ID}).encode("utf-8")
    event.update(rule_type="mover", price=105.45, threshold=5.0, previous_close=100.0,
                 change_pct=5.45, direction="up")

    assert delivery.deliver_discord(event, "23") == _MESSAGE_ID

    factory.assert_called_once_with("discord.com", timeout=5)
    connection.close.assert_called_once()
    assert connection.request.call_args.args == ("POST", f"{_HOOK_PATH}?wait=true")
    assert connection.request.call_args.kwargs["headers"]["User-Agent"].startswith("DiscordBot (")
    payload = json.loads(connection.request.call_args.kwargs["body"])
    assert payload["allowed_mentions"] == {"parse": []}
    embed = payload["embeds"][0]
    assert embed["title"] == "NBIS moved +5.45%"
    assert embed["timestamp"] == "2026-11-30T15:42:00+00:00"
    fields = {field["name"]: field["value"] for field in embed["fields"]}
    assert fields == {
        "Observed price": "$105.45",
        "Threshold": "5% up",
        "Compared with": "Previous trading session close ($100.00)",
    }


def test_discord_crypto_mover_keeps_small_prices_and_24_hour_context(discord_connection, event):
    _, connection = discord_connection
    connection.getresponse.return_value.status = 200
    connection.getresponse.return_value.read.return_value = json.dumps({"id": _MESSAGE_ID}).encode()
    event.update(kind="crypto", symbol="small-coin", rule_type="mover", price=0.00001,
                 threshold=5.0, change_pct=-7.2)
    delivery.deliver_discord(event, "23")
    embed = json.loads(connection.request.call_args.kwargs["body"])["embeds"][0]
    assert embed["url"] == "https://tickertracker.info/crypto"
    assert {field["value"] for field in embed["fields"]} == {"$0.00001", "5% down", "Rolling 24 hours"}


@pytest.mark.parametrize("http_status,retryable,unknown", [
    (302, False, False),
    (404, False, False),
    (429, True, False),
    (503, False, True),
])
def test_discord_http_failures_are_safe(discord_connection, event, http_status, retryable, unknown):
    _, connection = discord_connection
    response = connection.getresponse.return_value
    response.status = http_status
    response.getheader.return_value = None
    response.read.return_value = b'{"retry_after": 3.2}'
    with pytest.raises(delivery.DeliveryError) as failure:
        delivery.deliver_discord(event, "23")
    assert failure.value.retryable == retryable
    assert failure.value.unknown == unknown
    assert failure.value.retry_after == (3.2 if http_status == 429 else None)
    assert _HOOK_PATH not in str(failure.value)


def test_discord_read_timeout_is_unknown(discord_connection, event):
    _, connection = discord_connection
    connection.getresponse.side_effect = TimeoutError(_HOOK_PATH)
    with pytest.raises(delivery.DeliveryError) as failure:
        delivery.deliver_discord(event, "23")
    assert failure.value.unknown and not failure.value.retryable
    assert _HOOK_PATH not in str(failure.value)


@pytest.mark.parametrize("host", [
    "http://discord.com",
    "https://discord.com.evil.invalid",
    "https://evil.invalid@discord.com",
    "https://discord.com:443",
])
def test_discord_requires_canonical_https_webhook(monkeypatch, host):
    monkeypatch.setenv("DISCORD_PRICE_ALERT_WEBHOOK_URL", host + _HOOK_PATH)
    assert not delivery.discord_configured()
