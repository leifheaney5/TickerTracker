"""Add price target notifications, mover preferences, and delivery receipts."""

from alembic import context, op
import sqlalchemy as sa

revision = "jj01_price_notifications"
down_revision = ("ii01_2fa_webauthn", "gg01_buy_target")
branch_labels = None
depends_on = None


def upgrade():
    # The application also initializes missing tables on startup.
    existing = set() if context.is_offline_mode() else set(sa.inspect(op.get_bind()).get_table_names())
    if "price_alert_targets" not in existing:
        op.create_table(
            "price_alert_targets",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("kind", sa.String(6), nullable=False),
            sa.Column("symbol", sa.String(64), nullable=False),
            sa.Column("side", sa.String(4), nullable=False),
            sa.Column("threshold", sa.Float()),
            sa.Column("email", sa.Boolean(), nullable=False),
            sa.Column("discord", sa.Boolean(), nullable=False),
            sa.Column("arm_id", sa.String(32), nullable=False),
            sa.Column("armed_at", sa.DateTime(), nullable=False),
            sa.Column("triggered_at", sa.DateTime()),
            sa.UniqueConstraint("user_id", "kind", "symbol", "side", name="uq_price_alert_target"),
        )
        op.create_index("ix_price_alert_targets_symbol", "price_alert_targets", ["kind", "symbol"])
    if "price_alert_preferences" not in existing:
        op.create_table(
            "price_alert_preferences",
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), primary_key=True),
            sa.Column("movers_threshold", sa.Float()),
            sa.Column("movers_email", sa.Boolean(), nullable=False),
            sa.Column("movers_discord", sa.Boolean(), nullable=False),
            sa.Column("enabled_at", sa.DateTime(), nullable=False),
        )
    if "price_alert_events" not in existing:
        op.create_table(
            "price_alert_events",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("event_key", sa.String(160), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("target_id", sa.Integer(), sa.ForeignKey("price_alert_targets.id")),
            sa.Column("kind", sa.String(6), nullable=False),
            sa.Column("symbol", sa.String(64), nullable=False),
            sa.Column("rule_type", sa.String(5), nullable=False),
            sa.Column("direction", sa.String(4), nullable=False),
            sa.Column("price", sa.Float(), nullable=False),
            sa.Column("threshold", sa.Float(), nullable=False),
            sa.Column("previous_close", sa.Float()),
            sa.Column("change_pct", sa.Float()),
            sa.Column("observed_at", sa.DateTime(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.UniqueConstraint("event_key", name="uq_price_alert_event_key"),
        )
        op.create_index("ix_price_alert_event_mover", "price_alert_events", [
            "user_id", "kind", "symbol", "rule_type", "direction", "observed_at",
        ])
    if "price_alert_deliveries" not in existing:
        op.create_table(
            "price_alert_deliveries",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("event_id", sa.Integer(), sa.ForeignKey("price_alert_events.id"), nullable=False),
            sa.Column("channel", sa.String(7), nullable=False),
            sa.Column("status", sa.String(12), nullable=False),
            sa.Column("available_at", sa.DateTime(), nullable=False),
            sa.Column("attempts", sa.Integer(), nullable=False),
            sa.Column("lease_until", sa.DateTime()),
            sa.Column("provider_id", sa.String(100)),
            sa.UniqueConstraint("event_id", "channel", name="uq_price_alert_delivery_channel"),
        )
        op.create_index("ix_price_alert_delivery_due", "price_alert_deliveries", ["status", "available_at"])


def downgrade():
    op.drop_table("price_alert_deliveries")
    op.drop_table("price_alert_events")
    op.drop_table("price_alert_preferences")
    op.drop_table("price_alert_targets")
