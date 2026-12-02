"""Exercise user-scoped digest preferences and browser enrollment over HTTP."""

import base64

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from app import app
import db
import models


def _client(account):
    client = app.test_client()
    with client.session_transaction() as session:
        session["_user_id"] = str(account)
        session["_fresh"] = True
    return client


def _seed_users():
    with db.get_session() as session:
        session.add_all([models.User(id=1, email="owner@example.test", email_verified=True, plan="pro"),
                         models.User(id=2, email="other@example.test", email_verified=True)])
        session.flush()
        session.add(models.Settings(user_id=1, unsub_token="test-unsubscribe-token"))
        session.commit()


def _push_keys(key_number):
    point = ec.derive_private_key(key_number, ec.SECP256R1()).public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint,
    )
    return {name: base64.urlsafe_b64encode(value).decode().rstrip("=") for name, value in (
        ("p256dh", point), ("auth", bytes([key_number]) * 16),
    )}


def test_digest_options_and_unsubscribe_are_independent(monkeypatch):
    _seed_users()
    monkeypatch.setenv("BILLING_ENABLED", "true")
    owner, other = _client(1), _client(2)
    assert other.patch("/api/settings", json={"daily_digest": True}).status_code == 402
    saved = owner.patch("/api/settings", json={"news_digest": True, "daily_digest": True})
    assert saved.status_code == 200
    assert saved.json["data"]["news_digest"] and saved.json["data"]["daily_digest"]
    assert owner.get("/api/unsubscribe/test-unsubscribe-token/daily").status_code == 200
    prefs = owner.get("/api/settings").json["data"]
    assert prefs["news_digest"] is True and prefs["daily_digest"] is False


def test_browser_endpoint_claim_requires_the_subscription_keys():
    _seed_users()
    owner, other = _client(1), _client(2)
    subscribe = "/api/push/subscribe"
    status = "/api/push/subscription-status"
    endpoint = "https://fcm.googleapis.com/fcm/send/owner-test"
    payload = {"endpoint": endpoint, "keys": _push_keys(1)}
    assert owner.post(subscribe, json={**payload, "endpoint": "https://example.test/push"}).status_code == 400
    assert owner.post(subscribe, json=payload).status_code == 200
    assert owner.post(status, json={"endpoint": endpoint}).json["data"]["subscribed"] is True
    assert other.post(subscribe, json={**payload, "keys": _push_keys(2)}).status_code == 409
    assert other.post(status, json={"endpoint": endpoint}).json["data"]["subscribed"] is False
    assert other.post(subscribe, json=payload).status_code == 200
    assert owner.post(status, json={"endpoint": endpoint}).json["data"]["subscribed"] is False
    assert other.post(status, json={"endpoint": endpoint}).json["data"]["subscribed"] is True
