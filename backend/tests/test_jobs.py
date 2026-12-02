import jobs


def test_main_dispatches_check_alerts(monkeypatch):
    called = []
    monkeypatch.setattr("price_alert_worker.reconcile_prices", lambda: called.append("reconcile") or 1)
    monkeypatch.setattr("services.price_alerts.drain_deliveries",
                        lambda *, channel: called.append(channel) or 1)
    monkeypatch.setattr(jobs, "check_alerts", lambda: called.append("legacy") or 3)
    rc = jobs.main(["check-alerts"])
    assert rc == 0 and called == ["reconcile", "discord", "email", "push", "legacy"]


def test_main_dispatches_weekly_digest(monkeypatch):
    called = {}
    monkeypatch.setattr(jobs, "send_weekly_digest", lambda: called.setdefault("d", 1) or 2)
    rc = jobs.main(["weekly-digest"])
    assert rc == 0 and called.get("d") == 1


def test_main_dispatches_daily_digest(monkeypatch):
    called = []
    monkeypatch.setattr(jobs, "send_daily_digest", lambda: called.append("daily") or 1)
    assert jobs.main(["daily-digest"]) == 0
    assert called == ["daily"]


def test_main_unknown_command_returns_nonzero():
    assert jobs.main(["nope"]) != 0
