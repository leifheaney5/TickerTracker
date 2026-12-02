import datetime as dt

import pytest

import db
import models
from app import app
from services import price_alert_delivery, price_alerts
from services.alerts import check_alerts


@pytest.fixture
def alerts_fixture(monkeypatch):
    now = [dt.datetime(2026, 11, 30, 15, 40)]
    monkeypatch.setattr(price_alerts, "_now", lambda: now[0])
    monkeypatch.setenv("RESEND_API_KEY", "mock-resend")
    monkeypatch.setenv("TICKERTRACKER_DISCORD_ALERT_USER_ID", "1")
    monkeypatch.setattr(price_alert_delivery, "discord_configured", lambda: True)
    monkeypatch.delenv("BILLING_ENABLED", raising=False)
    with db.get_session() as session:
        session.add_all([models.User(id=1, email="owner@example.test", email_verified=True),
                         models.User(id=2, email="other@example.test", email_verified=True)])
        session.flush()
        session.add_all([models.Watchlist(id=1, user_id=1), models.Watchlist(id=2, user_id=1),
                         models.Watchlist(id=3, user_id=2)])
        session.flush()
        session.add_all([
            models.WatchlistItem(user_id=1, watchlist_id=1, symbol="ORCL", kind="stock", target=115),
            models.WatchlistItem(user_id=1, watchlist_id=2, symbol="ORCL", kind="stock"),
            models.WatchlistItem(user_id=1, watchlist_id=1, symbol="NBIS", kind="stock"),
            models.WatchlistItem(user_id=1, watchlist_id=1, symbol="bitcoin", kind="crypto"),
            models.WatchlistItem(user_id=2, watchlist_id=3, symbol="ORCL", kind="stock"),
        ])
        session.commit()
    return now


def _target(symbol="ORCL", side="sell", threshold=115, **overrides):
    return dict({"kind": "stock", "symbol": symbol, "side": side, "threshold": threshold,
                 "email": True, "discord": True}, **overrides)


def _observe(now, price, symbol="ORCL", kind="stock", **data):
    return price_alerts.evaluate_quote(kind, symbol, price, now[0].replace(tzinfo=dt.UTC), **data)


def _client(uid=None):
    client = app.test_client()
    if uid is not None:
        with client.session_transaction() as session:
            session["_user_id"] = str(uid)
            session["_fresh"] = True
    return client


def test_alert_api_requires_auth_ownership_and_configured_discord_owner(alerts_fixture):
    assert _client().get("/api/price-alerts/targets").status_code == 401
    assert _client().patch("/api/price-alerts/settings", json={}).status_code == 401
    owner, other = _client(1), _client(2)
    target_url = "/api/price-alerts/targets"
    settings_url = "/api/price-alerts/settings"
    assert owner.get(settings_url).json["data"]["discord_available"] is True
    assert other.get(settings_url).json["data"]["discord_available"] is False
    assert other.put(target_url, json=_target()).status_code == 403
    assert other.put(target_url, json=_target("NBIS", discord=False)).status_code == 404
    assert owner.put(target_url, json=_target(threshold=True)).status_code == 400
    assert owner.patch(settings_url, json={"movers_email": "false"}).status_code == 400
    assert owner.patch(settings_url, json={"movers_threshold": -5}).status_code == 400
    assert owner.put(target_url, json=_target()).status_code == 200
    assert [row["symbol"] for row in owner.get(target_url).json["data"]] == ["ORCL"]
    assert other.get(target_url).json["data"] == []


def test_verification_and_billing_control_email_without_blocking_discord(alerts_fixture, monkeypatch):
    monkeypatch.setenv("BILLING_ENABLED", "true")
    with pytest.raises(price_alerts.RuleError, match="verified email"):
        price_alerts.save_target(1, _target())
    rule = price_alerts.save_target(1, _target(email=False))
    assert rule["discord"]
    with db.get_session() as session:
        session.add(models.BillingSubscription(user_id=1, plan="pro", status="active"))
        session.commit()
    assert price_alerts.save_target(1, _target())["email"]
    with db.get_session() as session:
        session.get(models.User, 1).email_verified = False
        session.commit()
    assert price_alerts.get_settings(1)["email_available"] is False


def test_email_delivery_ready_requires_configured_sender_and_eligible_recipient(alerts_fixture, monkeypatch):
    settings_url = "/api/price-alerts/settings"
    owner = _client(1)
    monkeypatch.delenv("MAIL_FROM", raising=False)
    settings = owner.get(settings_url).json["data"]
    assert settings["email_available"] is True
    assert settings["email_delivery_ready"] is False

    monkeypatch.setenv("MAIL_FROM", "alerts@example.test")
    settings = owner.patch(settings_url, json={"movers_threshold": None}).json["data"]
    assert settings["email_delivery_ready"] is True

    monkeypatch.delenv("RESEND_API_KEY")
    assert owner.get(settings_url).json["data"]["email_delivery_ready"] is False
    monkeypatch.setenv("RESEND_API_KEY", "mock-resend")
    monkeypatch.setenv("BILLING_ENABLED", "true")
    assert owner.get(settings_url).json["data"]["email_delivery_ready"] is False


def test_target_readback_reports_only_the_users_current_generation(alerts_fixture, monkeypatch):
    now = alerts_fixture
    target_url = "/api/price-alerts/targets"
    owner, other = _client(1), _client(2)
    assert owner.put(target_url, json=_target()).json["data"]["last_trigger"] is None
    assert other.put(target_url, json=_target(threshold=130, discord=False)).status_code == 200
    assert _observe(now, 116.25) == 1

    def unknown_delivery(*_args):
        raise price_alert_delivery.DeliveryError("Provider outcome unknown", unknown=True)

    monkeypatch.setattr(price_alert_delivery, "deliver_email", lambda *_args: "email-private-receipt")
    monkeypatch.setattr(price_alert_delivery, "deliver_discord", unknown_delivery)
    assert price_alerts.drain_deliveries() == 1
    rule, = owner.get(target_url).json["data"]
    last_trigger = {
        "price": 116.25,
        "observed_at": "2026-11-30T15:40:00+00:00",
        "deliveries": {"email": "sent", "discord": "unknown"},
    }
    assert rule["last_trigger"] == last_trigger
    assert other.get(target_url).json["data"][0]["last_trigger"] is None
    assert owner.put(target_url, json=_target(discord=False)).json["data"]["last_trigger"] == last_trigger

    now[0] += dt.timedelta(seconds=5)
    rearmed = owner.put(target_url, json=_target(discord=False, rearm=True)).json["data"]
    assert rearmed["triggered_at"] is None and rearmed["last_trigger"] is None
    assert owner.get(target_url).json["data"][0]["last_trigger"] is None
    assert _observe(now, 117) == 1
    assert owner.get(target_url).json["data"][0]["last_trigger"] == {
        "price": 117,
        "observed_at": "2026-11-30T15:40:05+00:00",
        "deliveries": {"email": "pending"},
    }


def test_targets_hit_once_and_can_be_rearmed(alerts_fixture):
    now = alerts_fixture
    price_alerts.save_target(1, _target())
    price_alerts.save_target(1, _target("NBIS", "buy", 80))
    assert price_alerts.active_symbols() == {"stock": {"ORCL", "NBIS"}, "crypto": set()}
    assert _observe(now, 114.99) == 0
    assert _observe(now, 115) == 1
    assert _observe(now, 120) == 0
    assert _observe(now, 79.95, "NBIS") == 1
    assert price_alerts.active_symbols()["stock"] == set()
    assert price_alerts.save_target(1, _target(discord=False))["triggered_at"] is not None
    now[0] += dt.timedelta(seconds=5)
    assert price_alerts.save_target(1, _target(rearm=True))["triggered_at"] is None
    assert _observe(now, 116) == 1
    with db.get_session() as session:
        assert session.query(models.PriceAlertEvent).count() == 3
        assert session.query(models.PriceAlertDelivery).count() == 6


def test_stale_and_unproven_observations_do_not_trigger(alerts_fixture):
    now = alerts_fixture
    price_alerts.save_target(1, _target())
    price_alerts.update_settings(1, {"movers_threshold": 5})
    current = now[0].replace(tzinfo=dt.UTC)
    assert price_alerts.evaluate_quote("stock", "ORCL", 120, current - dt.timedelta(minutes=3)) == 0
    assert price_alerts.evaluate_quote("stock", "ORCL", 120, current + dt.timedelta(minutes=1)) == 0
    assert price_alerts.evaluate_quote("stock", "ORCL", 120, now[0]) == 0
    assert _observe(now, 110, previous_close=100) == 0
    assert _observe(now, 110, previous_close=None, session_date=now[0].date()) == 0


def test_movers_dedupe_across_lists_and_recur_by_session_and_rolling_day(alerts_fixture):
    now = alerts_fixture
    assert price_alerts.update_settings(1, {"movers_threshold": 5})["movers_discord"]
    assert price_alerts.active_symbols() == {"stock": {"ORCL", "NBIS"}, "crypto": {"bitcoin"}}

    def stock(price):
        return _observe(now, price, previous_close=100, session_date=now[0].date())

    def crypto(change):
        return _observe(now, 100_000, "bitcoin", "crypto", change_pct=change)

    assert stock(104.99) == 0
    assert stock(105) == 1
    assert stock(106) == 0
    assert stock(94) == 1
    assert crypto(5.5) == 1
    now[0] += dt.timedelta(hours=23)
    assert stock(110) == 1
    assert crypto(6) == 0
    assert crypto(-5) == 1
    now[0] += dt.timedelta(hours=1)
    assert crypto(6) == 1
    recent = price_alerts.get_settings(1)["last_mover"]
    assert recent["symbol"] == "bitcoin" and recent["change_pct"] == 6
    assert recent["deliveries"] == {"discord": "pending"}
    assert price_alerts.get_settings(2)["last_mover"] is None
    with db.get_session() as session:
        assert session.query(models.PriceAlertEvent).count() == 6
        assert {item.channel for item in session.query(models.PriceAlertDelivery)} == {"discord"}


def test_channel_retry_cannot_resend_successful_channel(alerts_fixture, monkeypatch):
    now = alerts_fixture
    price_alerts.save_target(1, _target())
    assert _observe(now, 115) == 1
    calls = []

    def email(event, recipient, key):
        assert event["observed_at"].tzinfo is dt.UTC
        assert recipient == "owner@example.test"
        calls.append(("email", key))
        return "email-receipt"

    def discord(event, key):
        assert event["symbol"] == "ORCL"
        calls.append(("discord", key))
        if len(calls) == 2:
            raise price_alert_delivery.DeliveryError("rate limited", retryable=True, retry_after=15)
        return "discord-receipt"

    monkeypatch.setattr(price_alert_delivery, "deliver_email", email)
    monkeypatch.setattr(price_alert_delivery, "deliver_discord", discord)
    assert price_alerts.drain_deliveries() == 1
    now[0] += dt.timedelta(seconds=14)
    assert price_alerts.drain_deliveries() == 0
    now[0] += dt.timedelta(seconds=1)
    assert price_alerts.drain_deliveries() == 1
    assert [channel for channel, _ in calls] == ["email", "discord", "discord"]
    assert calls[1] == calls[2]
    with db.get_session() as session:
        assert {item.provider_id for item in session.query(models.PriceAlertDelivery)} == {
            "email-receipt", "discord-receipt",
        }


def test_removed_rule_cancels_pending_delivery_and_suppresses_legacy_email(alerts_fixture, monkeypatch):
    now = alerts_fixture
    price_alerts.save_target(1, _target())
    assert _observe(now, 115) == 1
    assert price_alerts.save_target(1, _target(threshold=None)) is None
    assert price_alerts.list_targets(1) == []

    def unexpected(*args, **kwargs):
        pytest.fail("notification sent after disabling the rule")

    monkeypatch.setattr(price_alert_delivery, "deliver_email", unexpected)
    monkeypatch.setattr(price_alert_delivery, "deliver_discord", unexpected)
    assert price_alerts.drain_deliveries() == 0
    monkeypatch.setattr("services.alerts.billing.is_pro", lambda uid: True)
    quote_fn = lambda symbols: ({"ORCL": {"price": 115}}, "finnhub")
    assert check_alerts(now=now[0], quote_fn=quote_fn, send_fn=unexpected) == 0
    with db.get_session() as session:
        assert {item.status for item in session.query(models.PriceAlertDelivery)} == {"cancelled"}


def test_legacy_price_alerts_cannot_use_a_mock_price_in_a_mixed_batch(alerts_fixture, monkeypatch, caplog):
    from services import quotes

    with db.get_session() as session:
        session.query(models.WatchlistItem).filter_by(symbol="NBIS").one().target = 1
        session.commit()

    def quote(symbol):
        if symbol == "NBIS":
            raise RuntimeError("test provider unavailable: https://example.test/?token=sample-credential")
        return {"price": 115}

    monkeypatch.setattr(quotes.cache, "cached", lambda key, ttl, producer: (producer(), False))
    monkeypatch.setattr(quotes.finnhub, "fetch_quote", quote)
    monkeypatch.setattr(quotes, "yahoo_quote", quote)
    monkeypatch.setattr(quotes, "mock_quote", lambda symbol: {"price": 900})
    monkeypatch.setattr("services.alerts.billing.is_pro", lambda uid: True)
    sent = []
    with caplog.at_level("INFO"):
        assert check_alerts(now=alerts_fixture[0], send_fn=lambda _, subject, __: sent.append(subject) or True) == 1
        combined, source = quotes.get_quotes(["ORCL", "NBIS"])
        assert source == "finnhub"
        assert combined["ORCL"]["quote_source"] == "finnhub"
        assert combined["NBIS"]["quote_source"] == "mock"
    assert sent == ["ORCL hit your sell target"]
    assert "trying Yahoo" in caplog.text
    assert "sample-credential" not in caplog.text


def test_browser_only_alert_delivers_to_enrolled_account_devices(alerts_fixture, monkeypatch):
    from providers import webpush

    now = alerts_fixture
    monkeypatch.setattr(webpush, "vapid_public_key", lambda: "configured")
    monkeypatch.setattr(webpush, "push_delivery_configured", lambda: True)
    with db.get_session() as session:
        for user_id, device in [(1, "active"), (1, "expired"), (2, "other-account")]:
            session.add(models.PushSubscription(user_id=user_id,
                                                endpoint=f"https://fcm.googleapis.com/fcm/send/{device}",
                                                p256dh="mock-key", auth="mock-auth"))
        session.commit()

    assert price_alerts.get_settings(1)["push_available"]
    price_alerts.save_target(1, _target(email=False, discord=False, push=True))
    assert _observe(now, 115) == 1
    attempts = []

    def push(subscription, payload):
        device = subscription["endpoint"].rsplit("/", 1)[-1]
        attempts.append(device)
        assert payload["title"] == "ORCL sell target reached"
        if device == "expired":
            raise webpush.PushDeliveryError("expired", expired=True)

    monkeypatch.setattr(webpush, "deliver_push", push)
    assert price_alerts.drain_deliveries(channel="push") == 1
    assert price_alerts.drain_deliveries(channel="push") == 0
    assert sorted(attempts) == ["active", "expired"]
    with db.get_session() as session:
        assert session.query(models.PushSubscription).filter_by(user_id=1).count() == 1
        delivery = session.query(models.PriceAlertDelivery).one()
        assert delivery.channel == "push" and delivery.status == "sent"
