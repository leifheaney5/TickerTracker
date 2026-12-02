from sqlalchemy import (Column, Integer, String, Float, Boolean, DateTime, Date,
                        ForeignKey, false, func, UniqueConstraint, Index, Text)
from db import Base
from flask_login import UserMixin
from auth.crypto import EncryptedString


class User(UserMixin, Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True)
    email = Column(String, nullable=False, unique=True, index=True)
    name = Column(String, default="")
    phone = Column(EncryptedString, default="")
    created_at = Column(DateTime, server_default=func.now())
    password_hash = Column(String, nullable=True)
    email_verified = Column(Boolean, default=False)
    plan = Column(String, default="free")  # 'free' | 'premium'
    # TOTP 2FA — nullable so existing users are unaffected.
    # totp_secret stored encrypted at rest via EncryptedString.
    totp_secret = Column(EncryptedString, nullable=True)
    totp_enabled = Column(Boolean, nullable=False, default=False)


class WatchlistItem(Base):
    __tablename__ = "watchlist_items"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    watchlist_id = Column(Integer, ForeignKey("watchlists.id"), nullable=True, index=True)
    symbol = Column(String, nullable=False)
    position = Column(Integer, default=0)
    buy_target = Column(Float, default=0.0)
    target = Column(Float, default=0.0)
    alert_price = Column(Float, default=0.0)
    alert_dir = Column(String, default="above")
    alert_active = Column(Boolean, default=False)
    alert_last_fired_at = Column(DateTime, nullable=True)
    kind = Column(String, default="stock")            # "stock" | "crypto"
    coin_name = Column(String, default="")            # cached display name (crypto)
    created_at = Column(DateTime, server_default=func.now())
    # Volume-spike alert: fire when today's volume exceeds trailing avg by this %.
    # Non-null + >0 means active. Uses Yahoo daily history (last 20 sessions as baseline).
    vol_spike_pct = Column(Float, nullable=True)
    # Earnings proximity alert: fire when next earnings date is within this many days.
    # Non-null + >0 means active. De-duped via AlertLog (one email per earnings event).
    earnings_days = Column(Integer, nullable=True)


class Watchlist(Base):
    __tablename__ = "watchlists"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String, nullable=False, default="My Watchlist")
    position = Column(Integer, default=0)
    share_token = Column(String, nullable=True, index=True)
    created_at = Column(DateTime, server_default=func.now())


class Holding(Base):
    __tablename__ = "holdings"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    symbol = Column(String, nullable=False)
    shares = Column(Float, default=0.0)
    avg_cost = Column(Float, default=0.0)
    # Accumulated realized P&L from sells + total fees paid on this position.
    # Nullable/defaulted so existing rows and the legacy POST /api/holdings setter
    # continue to work without migration breakage.
    realized_pnl = Column(Float, default=0.0, nullable=True)
    fees_paid = Column(Float, default=0.0, nullable=True)


class Transaction(Base):
    """Individual buy/sell ledger entries; source of truth for average-cost
    accounting. Holdings are derived from replaying these entries, but for
    performance we also keep a running Holding row that is updated atomically
    with each transaction.

    Index on (user_id, symbol) covers the common query pattern (all txns for
    a given user + symbol). executed_at defaults to now() but callers can pass
    a historical timestamp for back-filled imports.
    """
    __tablename__ = "transactions"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    symbol = Column(String, nullable=False)
    kind = Column(String, nullable=False)          # 'buy' | 'sell'
    quantity = Column(Float, nullable=False)
    price = Column(Float, nullable=False)
    fees = Column(Float, default=0.0)
    executed_at = Column(DateTime, server_default=func.now(), nullable=False)
    note = Column(String, nullable=True)
    __table_args__ = (
        Index("ix_transactions_user_symbol", "user_id", "symbol"),
    )


class AlertLog(Base):
    __tablename__ = "alert_log"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    symbol = Column(String, nullable=False)
    price = Column(Float, default=0.0)
    triggered_at = Column(DateTime, server_default=func.now())
    # 'price' (default/legacy), 'volume_spike', 'earnings'
    alert_kind = Column(String, nullable=True, default="price")


class PriceAlertTarget(Base):
    __tablename__ = "price_alert_targets"
    __table_args__ = (
        UniqueConstraint("user_id", "kind", "symbol", "side", name="uq_price_alert_target"),
        Index("ix_price_alert_targets_symbol", "kind", "symbol"),
    )

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    kind = Column(String(6), nullable=False)
    symbol = Column(String(64), nullable=False)
    side = Column(String(4), nullable=False)
    # A disabled rule suppresses the legacy automatic email for the same target.
    threshold = Column(Float)
    email = Column(Boolean, nullable=False)
    discord = Column(Boolean, nullable=False)
    push = Column(Boolean, nullable=False, default=False, server_default=false())
    arm_id = Column(String(32), nullable=False)
    armed_at = Column(DateTime, nullable=False)
    triggered_at = Column(DateTime)


class PriceAlertPreference(Base):
    __tablename__ = "price_alert_preferences"

    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    movers_threshold = Column(Float)
    movers_email = Column(Boolean, nullable=False)
    movers_discord = Column(Boolean, nullable=False)
    movers_push = Column(Boolean, nullable=False, default=False, server_default=false())
    enabled_at = Column(DateTime, nullable=False)


class PriceAlertEvent(Base):
    __tablename__ = "price_alert_events"
    __table_args__ = (
        UniqueConstraint("event_key", name="uq_price_alert_event_key"),
        Index("ix_price_alert_event_mover", "user_id", "kind", "symbol", "rule_type",
              "direction", "observed_at"),
    )

    id = Column(Integer, primary_key=True)
    event_key = Column(String(160), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    target_id = Column(Integer, ForeignKey("price_alert_targets.id"))
    kind = Column(String(6), nullable=False)
    symbol = Column(String(64), nullable=False)
    rule_type = Column(String(5), nullable=False)
    direction = Column(String(4), nullable=False)
    price = Column(Float, nullable=False)
    threshold = Column(Float, nullable=False)
    previous_close = Column(Float)
    change_pct = Column(Float)
    observed_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, nullable=False)


class PriceAlertDelivery(Base):
    __tablename__ = "price_alert_deliveries"
    __table_args__ = (
        UniqueConstraint("event_id", "channel", name="uq_price_alert_delivery_channel"),
        Index("ix_price_alert_delivery_due", "status", "available_at"),
    )

    id = Column(Integer, primary_key=True)
    event_id = Column(Integer, ForeignKey("price_alert_events.id"), nullable=False)
    channel = Column(String(7), nullable=False)
    status = Column(String(12), nullable=False, default="pending")
    available_at = Column(DateTime, nullable=False)
    attempts = Column(Integer, nullable=False, default=0)
    lease_until = Column(DateTime)
    provider_id = Column(String(100))


class Settings(Base):
    __tablename__ = "settings"
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    broker_connected = Column(Boolean, default=False)
    broker_name = Column(String, default="")
    live_updates = Column(Boolean, default=True)
    alert_notifs = Column(Boolean, default=True)
    news_digest = Column(Boolean, default=False)
    daily_digest = Column(Boolean, nullable=False, default=False, server_default=false())
    last_daily_digest_on = Column(Date)
    hide_balances = Column(Boolean, default=False)
    currency = Column(String, default="USD")
    share_token = Column(String, nullable=True, index=True)
    unsub_token = Column(String, nullable=True, index=True)


class CustomSymbol(Base):
    __tablename__ = "custom_symbols"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    symbol = Column(String, nullable=False)
    name = Column(String, default="")
    sector = Column(String, default="—")
    group = Column(String, default="Tech")
    exch = Column(String, default="—")


class OAuthIdentity(Base):
    __tablename__ = "oauth_identities"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    provider = Column(String, nullable=False)
    subject = Column(String, nullable=False)
    __table_args__ = (UniqueConstraint("provider", "subject", name="uq_provider_subject"),)


class EmailToken(Base):
    __tablename__ = "email_tokens"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    kind = Column(String, nullable=False)            # 'verify' | 'reset'
    token_hash = Column(String, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    used_at = Column(DateTime, nullable=True)


class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    id = Column(Integer, primary_key=True)
    email = Column(String, nullable=False, index=True)
    ip = Column(String, default="")
    created_at = Column(DateTime, server_default=func.now(), index=True)
    success = Column(Boolean, default=False)


class SavedScreen(Base):
    __tablename__ = "saved_screens"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    filters_json = Column(String, default="")
    created_at = Column(DateTime, server_default=func.now())


class BillingSubscription(Base):
    __tablename__ = "billing_subscriptions"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, unique=True, index=True)
    plan = Column(String, default="free")
    status = Column(String, default="")
    stripe_customer_id = Column(String, nullable=True, index=True)
    stripe_subscription_id = Column(String, nullable=True, index=True)
    stripe_price_id = Column(String, nullable=True)
    current_period_end = Column(DateTime, nullable=True)
    cancel_at_period_end = Column(Boolean, default=False)
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class StripeEvent(Base):
    __tablename__ = "stripe_events"
    event_id = Column(String, primary_key=True)
    event_type = Column(String, default="")
    received_at = Column(DateTime, server_default=func.now())


class SignalSnapshot(Base):
    """Daily Pulse snapshot per watched symbol — the durable first-party signal history.

    Symbol-scoped (not per-user): one row per symbol per day, the accruing time-series that
    cannot be backfilled. Powers Pulse sparklines and "shifted N days ago" annotations.
    """
    __tablename__ = "signal_snapshots"
    id = Column(Integer, primary_key=True)
    symbol = Column(String, nullable=False, index=True)
    date = Column(Date, nullable=False, index=True)
    pulse_score = Column(Float, default=0.0)
    pulse_band = Column(String, default="")
    sentiment_mood = Column(String, default="")
    price = Column(Float, default=0.0)
    created_at = Column(DateTime, server_default=func.now())
    __table_args__ = (UniqueConstraint("symbol", "date", name="uq_signal_symbol_date"),)


class PushSubscription(Base):
    """Web Push subscription per user device/browser.

    Stores the PushManager subscription object fields so the server can send
    push notifications. Multiple subscriptions per user are allowed (one per
    device/browser). Subscriptions that return 404/410 from the push service
    are pruned on delivery.
    """
    __tablename__ = "push_subscriptions"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    endpoint = Column(Text, nullable=False, unique=True)
    p256dh = Column(Text, nullable=False)   # ECDH public key (base64url)
    auth = Column(Text, nullable=False)     # auth secret (base64url)
    created_at = Column(DateTime, server_default=func.now())


class RecoveryCode(Base):
    """Single-use backup codes for TOTP 2FA recovery.

    Each code is hashed with Argon2 and may only be consumed once
    (used_at is set on consumption). On 2FA disable all codes are deleted.
    """
    __tablename__ = "recovery_codes"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    code_hash = Column(String, nullable=False)   # Argon2 hash of the plaintext code
    used_at = Column(DateTime, nullable=True)    # NULL = unused


class WebAuthnCredential(Base):
    """Registered WebAuthn / passkey credential per user device.

    credential_id and public_key are stored as base64url strings.
    Multiple credentials per user are supported (one per device/platform).
    """
    __tablename__ = "webauthn_credentials"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    # Unique byte-string identifier returned by the authenticator.
    credential_id = Column(Text, nullable=False, unique=True, index=True)
    # COSE-encoded public key, base64url.
    public_key = Column(Text, nullable=False)
    sign_count = Column(Integer, nullable=False, default=0)
    # Human-readable label set by the user (optional).
    label = Column(String, nullable=True, default="")
    created_at = Column(DateTime, server_default=func.now())
