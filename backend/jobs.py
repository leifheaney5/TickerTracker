"""Cron entrypoint. Run on Railway via:  python backend/jobs.py check-alerts
                                          python backend/jobs.py weekly-digest
                                          python backend/jobs.py daily-digest
                                          python backend/jobs.py snapshot-signals"""
import sys
import logging
from db import init_db
from services.alerts import check_alerts
from services.digest import send_daily_digest, send_weekly_digest
from services.signal_history import record_snapshots

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("jobs")


def main(argv) -> int:
    # Keep scheduled processes on the same additive schema initialization path
    # as the web app and live alert worker.
    init_db()
    if not argv:
        logger.error("usage: jobs.py <check-alerts|weekly-digest|daily-digest|snapshot-signals>")
        return 2
    cmd = argv[0]
    if cmd == "check-alerts":
        from price_alert_worker import reconcile_prices
        from services.price_alerts import drain_deliveries

        triggered = reconcile_prices()
        sent = sum(drain_deliveries(channel=channel) for channel in ("discord", "email", "push"))
        n = check_alerts()
        logger.info("price alert events: %s, confirmed deliveries: %s", triggered, sent)
        logger.info("alerts fired: %s", n)
        return 0
    if cmd == "weekly-digest":
        n = send_weekly_digest()
        logger.info("digests sent: %s", n)
        return 0
    if cmd == "daily-digest":
        n = send_daily_digest()
        logger.info("daily digests sent: %s", n)
        return 0
    if cmd == "snapshot-signals":
        n = record_snapshots()
        logger.info("signal snapshots written: %s", n)
        return 0
    logger.error("unknown command: %s", cmd)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
