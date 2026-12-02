"""Add daily digests and per-rule browser delivery preferences."""

from alembic import context, op
import sqlalchemy as sa

revision = "kk01_notification_preferences"
down_revision = "jj01_price_notifications"
branch_labels = None
depends_on = None


def upgrade():
    columns = {
        "settings": [sa.Column("daily_digest", sa.Boolean(), nullable=False, server_default=sa.false()),
                     sa.Column("last_daily_digest_on", sa.Date())],
        "price_alert_targets": [sa.Column("push", sa.Boolean(), nullable=False, server_default=sa.false())],
        "price_alert_preferences": [sa.Column("movers_push", sa.Boolean(), nullable=False, server_default=sa.false())],
    }
    inspector = None if context.is_offline_mode() else sa.inspect(op.get_bind())
    for table, additions in columns.items():
        existing = {column["name"] for column in inspector.get_columns(table)} if inspector else set()
        for column in additions:
            if column.name not in existing:
                op.add_column(table, column)


def downgrade():
    op.drop_column("price_alert_preferences", "movers_push")
    op.drop_column("price_alert_targets", "push")
    op.drop_column("settings", "last_daily_digest_on")
    op.drop_column("settings", "daily_digest")
