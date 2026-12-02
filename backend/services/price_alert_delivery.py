"""Format and deliver one already-recorded price alert."""

import datetime as dt
import json
import math
import os
import re
from contextlib import closing
from dataclasses import dataclass
from html import escape
from http.client import HTTPException, HTTPSConnection
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import requests

from providers import email, email_templates as theme


_DISCORD_HOST = "discord.com"
_DISCORD_WEBHOOK = re.compile(
    r"https://discord\.com(?P<path>/api/(?:v10/)?webhooks/[0-9]{17,20}/[A-Za-z0-9_-]{32,128})"
)
try:
    _MARKET_TIMEZONE = ZoneInfo("America/New_York")
except ZoneInfoNotFoundError:
    _MARKET_TIMEZONE = dt.timezone.utc


class DeliveryError(Exception):
    """Provider failure with a safe message for logs and delivery status."""

    def __init__(self, message: str, *, retryable: bool = False,
                 retry_after: float | None = None, unknown: bool = False):
        super().__init__(message)
        self.retryable = retryable
        self.retry_after = retry_after
        self.unknown = unknown


@dataclass(frozen=True)
class _Message:
    title: str
    price: str
    details: tuple[tuple[str, str], ...]
    observed: dt.datetime
    color: str
    asset_url: str
    asset_label: str


def _money(value: float, *, crypto: bool) -> str:
    if not crypto or value >= 1:
        return f"${value:,.2f}"
    rendered = f"{value:.8f}".rstrip("0")
    return f"${rendered}" if float(rendered) else f"${value:.4g}"


def _message(event: dict) -> _Message:
    symbol = re.sub(r"[^A-Za-z0-9.-]", "", event["symbol"])[:120]
    label = symbol.upper()
    crypto = event["kind"] == "crypto"
    direction = event["direction"]
    rule_type = event["rule_type"]
    threshold = event["threshold"]
    price = _money(event["price"], crypto=crypto)
    if rule_type == "mover":
        title = f"{label} moved {event['change_pct']:+.2f}%"
        baseline = "Rolling 24 hours" if crypto else "Previous trading session close"
        if not crypto and event.get("previous_close") is not None:
            baseline += f" ({_money(event['previous_close'], crypto=False)})"
        details = (("Threshold", f"{threshold:g}% {direction}"), ("Compared with", baseline))
    else:
        title = f"{label} {rule_type} target reached"
        comparison = "At or below" if rule_type == "buy" else "At or above"
        details = (
            (f"{rule_type.title()} target", f"{comparison} {_money(threshold, crypto=crypto)}"),
        )
    return _Message(
        title=title,
        price=price,
        details=details,
        observed=event["observed_at"].astimezone(dt.timezone.utc),
        color=theme.UP if direction == "up" else theme.DOWN,
        asset_url=f"{theme.APP_URL}/crypto" if crypto else f"{theme.APP_URL}/ticker/{quote(symbol)}",
        asset_label="View crypto prices" if crypto else f"View {label}",
    )


def _email_content(message: _Message) -> tuple[str, str]:
    observed = message.observed.astimezone(_MARKET_TIMEZONE).strftime("%b %d, %Y at %I:%M %p %Z")
    rows = (*message.details, ("Observed", observed))
    details_html = "".join(
        f'<tr><td style="padding:6px 0;color:#545d69">{escape(label)}</td>'
        f'<td align="right" style="padding:6px 0;font-weight:700">{escape(value)}</td></tr>'
        for label, value in rows
    )
    manage_url = f"{theme.APP_URL}/alerts"
    body = (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        f'style="margin:0 0 12px;border:1px solid #eceef1;border-left:4px solid {message.color};'
        'border-radius:10px"><tr><td style="padding:14px 16px">'
        '<div style="font-size:12px;color:#545d69">Observed price</div>'
        f'<div style="font-size:30px;font-weight:800;color:#11151b">{escape(message.price)}</div>'
        '</td></tr></table>'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">'
        f'{details_html}</table>'
        f'{theme.button(escape(message.asset_label), escape(message.asset_url, quote=True))}'
        f'<p style="margin:14px 0 0;font-size:13px"><a href="{manage_url}" '
        'style="color:#167447">Manage alerts</a></p>'
    )
    html = theme.shell(escape(message.title), body, preheader=f"Observed price {escape(message.price)}.")
    text = "\n".join([
        "Ticker Tracker", message.title, "", f"Observed price: {message.price}",
        *(f"{label}: {value}" for label, value in rows),
        "", f"{message.asset_label}: {message.asset_url}", f"Manage alerts: {manage_url}",
    ])
    return html, text


def deliver_email(event: dict, recipient: str, delivery_key: str) -> str:
    if not os.environ.get("RESEND_API_KEY"):
        raise DeliveryError("Resend is not configured")

    from resend.exceptions import NoContentError, ResendError

    message = _message(event)
    html, text = _email_content(message)
    try:
        result = email._resend_send({
            "from": os.environ.get("MAIL_FROM", "noreply@example.com"),
            "to": [recipient],
            "subject": f"Ticker Tracker · {message.title}",
            "html": html,
            "text": text,
            "tags": [{"name": "price_alert_delivery", "value": str(delivery_key)}],
        })
    except ResendError as exc:
        code = str(exc.code)
        if code == "429":
            raise DeliveryError("Resend rate limited the request", retryable=True) from None
        if re.fullmatch(r"4[0-9]{2}", code):
            raise DeliveryError(f"Resend rejected the request (HTTP {code})") from None
        raise DeliveryError("Resend delivery outcome is unknown", unknown=True) from None
    except requests.ConnectTimeout:
        raise DeliveryError("Resend connection timed out before sending", retryable=True) from None
    except (requests.RequestException, NoContentError, KeyError, ValueError):
        # The pinned SDK cannot set an HTTP idempotency key. A lost response
        # may have accepted the email, so retry definite rejections only.
        raise DeliveryError("Resend delivery outcome is unknown", unknown=True) from None
    if isinstance(result, dict) and isinstance(result.get("id"), str) and result["id"]:
        return result["id"]
    raise DeliveryError("Resend did not confirm delivery", unknown=True)


def _webhook_path() -> str | None:
    match = _DISCORD_WEBHOOK.fullmatch(os.environ.get("DISCORD_PRICE_ALERT_WEBHOOK_URL", "").strip())
    return match["path"] if match else None


def discord_configured() -> bool:
    return _webhook_path() is not None


def _retry_delay(value: str | float | None) -> float | None:
    try:
        delay = float(value)
    except (TypeError, ValueError):
        return None
    return delay if math.isfinite(delay) and delay >= 0 else None


def _discord_payload(message: _Message) -> dict:
    return {
        "username": "Ticker Tracker",
        "avatar_url": f"{theme.APP_URL}/icon-192.png",
        "allowed_mentions": {"parse": []},
        "embeds": [{
            "title": message.title,
            "url": message.asset_url,
            "color": int(message.color[1:], 16),
            "fields": [
                {"name": "Observed price", "value": message.price, "inline": True},
                *({"name": label, "value": value, "inline": True} for label, value in message.details),
            ],
            "description": f"[Manage alerts]({theme.APP_URL}/alerts)",
            "timestamp": message.observed.isoformat(),
            "footer": {"text": "Ticker Tracker Price Alerts"},
        }],
    }


def deliver_discord(event: dict, _delivery_key: str) -> str:
    path = _webhook_path()
    if path is None:
        raise DeliveryError("Discord is not configured")
    payload = json.dumps(_discord_payload(_message(event))).encode("utf-8")

    # Use a fixed TLS host and a validated path. This client does not follow
    # redirects or emit debug HTTP traffic, which would expose the path token.
    with closing(HTTPSConnection(_DISCORD_HOST, timeout=5)) as conn:
        try:
            conn.connect()
        except OSError:
            raise DeliveryError("Discord connection failed before sending", retryable=True) from None

        try:
            conn.request(
                "POST", f"{path}?wait=true", body=payload,
                headers={
                    "Content-Type": "application/json",
                    "User-Agent": f"DiscordBot ({theme.APP_URL}, 1.0)",
                },
            )
            response = conn.getresponse()
        except (OSError, HTTPException):
            raise DeliveryError("Discord delivery outcome is unknown", unknown=True) from None

        if response.status == 429:
            delay = _retry_delay(response.getheader("Retry-After"))
            if delay is None:
                try:
                    body = json.loads(response.read(16384))
                    if isinstance(body, dict):
                        delay = _retry_delay(body.get("retry_after"))
                except (OSError, HTTPException, ValueError):
                    pass
            raise DeliveryError("Discord rate limited the request", retryable=True, retry_after=delay)
        if response.status >= 500:
            raise DeliveryError("Discord delivery outcome is unknown", unknown=True)
        if not 200 <= response.status < 300:
            raise DeliveryError(f"Discord rejected the request (HTTP {response.status})")

        try:
            result = json.loads(response.read(16384))
        except (OSError, HTTPException, ValueError):
            raise DeliveryError("Discord did not confirm delivery", unknown=True) from None
        if isinstance(result, dict) and isinstance(result.get("id"), str) and re.fullmatch(
            r"[0-9]{17,20}", result["id"]
        ):
            return result["id"]
        raise DeliveryError("Discord did not confirm delivery", unknown=True)
