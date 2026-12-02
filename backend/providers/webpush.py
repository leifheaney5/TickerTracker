"""Send notifications to supported browser push services using VAPID."""

import base64
import binascii
import json
import logging
import math
import os
import re
from urllib.parse import urlsplit

import requests
from cryptography.hazmat.primitives.asymmetric import ec

logger = logging.getLogger(__name__)

try:
    from pywebpush import WebPushException, webpush as _webpush_send
except ImportError:
    _webpush_send = None

    class WebPushException(Exception):
        pass


_PUSH_HOSTS = {"fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"}
_PUSH_HOST_SUFFIXES = (".web.push.apple.com", ".notify.windows.com")
_URLSAFE = re.compile(r"[A-Za-z0-9_-]+={0,2}")


class PushDeliveryError(Exception):
    def __init__(self, message, *, expired=False, retryable=False, retry_after=None, unknown=False):
        super().__init__(message)
        self.expired = expired
        self.retryable = retryable
        self.retry_after = retry_after
        self.unknown = unknown


def valid_push_endpoint(endpoint: str) -> bool:
    # These endpoints are supplied by browsers. Restrict outbound requests to
    # known push services, including when an older stored endpoint is used.
    if not isinstance(endpoint, str) or not endpoint.isascii() or len(endpoint) > 4096:
        return False
    if any(ord(c) <= 32 or ord(c) == 127 or c == "\\" for c in endpoint):
        return False
    try:
        url = urlsplit(endpoint)
        host = url.hostname or ""
        return (
            url.scheme == "https"
            and url.netloc.lower() in {host, f"{host}:443"}
            and url.path not in ("", "/")
            and not url.fragment
            and (host in _PUSH_HOSTS or host.endswith(_PUSH_HOST_SUFFIXES))
        )
    except ValueError:
        return False


def _decode_key(value):
    if not isinstance(value, str) or len(value) > 128 or not _URLSAFE.fullmatch(value):
        return b""
    value = value.rstrip("=")
    try:
        return base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
    except (ValueError, binascii.Error):
        return b""


def _valid_public_key(value):
    point = _decode_key(value)
    if len(point) != 65 or point[0] != 4:
        return False
    try:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), point)
    except ValueError:
        return False
    return True


def valid_push_keys(p256dh: str, auth: str) -> bool:
    return len(_decode_key(auth)) == 16 and _valid_public_key(p256dh)


def vapid_public_key() -> str | None:
    key = os.environ.get("VAPID_PUBLIC_KEY", "").strip()
    return key.rstrip("=") if _valid_public_key(key) else None


def push_delivery_configured() -> bool:
    return _webpush_send is not None and bool(os.environ.get("VAPID_PRIVATE_KEY", "").strip())


class _PushSession(requests.Session):
    def post(self, url, **kwargs):
        return super().post(url, allow_redirects=False, **kwargs)


def _retry_after(response):
    try:
        delay = float(response.headers.get("Retry-After", ""))
    except (TypeError, ValueError):
        return None
    return delay if math.isfinite(delay) and delay >= 0 else None


def deliver_push(subscription: dict, payload: dict) -> None:
    """Send once or raise a safe error describing the delivery outcome."""
    if not push_delivery_configured():
        raise PushDeliveryError("Browser push delivery is not configured")
    endpoint = subscription["endpoint"]
    p256dh, auth = subscription["p256dh"], subscription["auth"]
    if not valid_push_endpoint(endpoint) or not valid_push_keys(p256dh, auth):
        raise PushDeliveryError("Invalid browser push subscription")

    try:
        with _PushSession() as session:
            session.trust_env = False
            response = _webpush_send(
                subscription_info={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
                data=json.dumps(payload),
                vapid_private_key=os.environ["VAPID_PRIVATE_KEY"].strip(),
                vapid_claims={"sub": os.environ.get("VAPID_CLAIMS_EMAIL", "mailto:noreply@tickertracker.info")},
                timeout=4,
                ttl=300,
                requests_session=session,
            )
    except WebPushException as exc:
        response = getattr(exc, "response", None)
        if response is None:
            raise PushDeliveryError("Browser push could not be prepared") from None
    except requests.ConnectTimeout:
        raise PushDeliveryError("Browser push connection timed out", retryable=True) from None
    except requests.RequestException:
        raise PushDeliveryError("Browser push outcome is unknown", unknown=True) from None
    except Exception:
        # Partially configured VAPID keys can make the signing SDK raise.
        # Treat unexpected SDK errors as uncertain without logging credentials.
        raise PushDeliveryError("Browser push outcome is unknown", unknown=True) from None

    status = response.status_code
    if 200 <= status < 300:
        return
    if status in (404, 410):
        raise PushDeliveryError("Browser push subscription expired", expired=True)
    if status == 429:
        raise PushDeliveryError("Browser push was rate limited", retryable=True, retry_after=_retry_after(response))
    if status >= 500:
        raise PushDeliveryError("Browser push outcome is unknown", unknown=True)
    raise PushDeliveryError(f"Browser push rejected (HTTP {status})")


def send_push(subscription: dict, payload: dict) -> bool:
    """Deliver legacy alerts, preserving the expired-subscription signal."""
    try:
        deliver_push(subscription, payload)
    except PushDeliveryError as exc:
        if exc.expired:
            raise WebPushException(str(exc)) from None
        logger.debug("Legacy browser push did not complete: %s", exc)
        return False
    return True
