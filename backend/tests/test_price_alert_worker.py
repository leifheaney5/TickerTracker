import datetime as dt
from threading import Event, Thread

import price_alert_worker as worker


_NOW = dt.datetime(2026, 11, 30, 15, 25, tzinfo=dt.timezone.utc)


def test_reconciliation_falls_back_only_to_real_fresh_observations(monkeypatch):
    observed = _NOW - dt.timedelta(seconds=10)
    stale = _NOW - dt.timedelta(minutes=3)
    finnhub = {
        "ORCL": {"price": 114.9999, "timestamp": observed.timestamp(), "previous_close": 108},
        "NBIS": {"price": 79.95, "timestamp": stale.timestamp(), "previous_close": 91},
        "MOCK": {"price": 115, "previous_close": 120},
    }
    yahoo_targets = []
    evaluated = {}
    closes = {}

    def yahoo(symbol):
        yahoo_targets.append(symbol)
        if symbol == "NBIS":
            return {"price": 79.97, "timestamp": observed.timestamp(), "previous_close": 90}
        return {"price": 115, "timestamp": stale.timestamp()}

    def evaluate(kind, symbol, price, stamp, **details):
        evaluated[symbol] = (kind, price, stamp, details)
        return 1

    monkeypatch.setattr(worker.finnhub, "fetch_alert_quote", finnhub.__getitem__)
    monkeypatch.setattr(worker.yahoo, "fetch_alert_quote", yahoo)
    monkeypatch.setattr(worker.coingecko, "fetch_alert_quotes", lambda _: {
        "ethereum": {"price": 2950.00001, "timestamp": observed.isoformat(), "change_pct": -5.431},
        "bitcoin": {"price": 66000, "timestamp": "2026-11-30T15:25:00"},
    })
    monkeypatch.setattr(worker, "evaluate_quote", evaluate)

    assert worker.reconcile_prices(
        now=_NOW,
        symbols={"stock": {"ORCL", "NBIS", "MOCK"}, "crypto": {"ethereum", "bitcoin"}},
        on_stock=lambda symbol, session, close: closes.update({symbol: (session, close)}),
    ) == 3
    assert set(yahoo_targets) == {"MOCK", "NBIS"}
    assert evaluated == {
        "ORCL": ("stock", 114.9999, observed, {"previous_close": 108, "session_date": _NOW.date()}),
        "NBIS": ("stock", 79.97, observed, {"previous_close": 90, "session_date": _NOW.date()}),
        "ethereum": ("crypto", 2950.00001, observed, {"change_pct": -5.431}),
    }
    assert closes == {"ORCL": (_NOW.date(), 108), "NBIS": (_NOW.date(), 90)}


def test_stream_buffer_preserves_a_brief_crossing_and_ignores_stale_ticks(monkeypatch):
    monkeypatch.setattr(worker, "_now", lambda: _NOW)
    trades = worker._TradeBuffer()
    epoch_ms = int(_NOW.timestamp() * 1000)
    trades.record("ORCL", 114.50, epoch_ms - 30)
    trades.record("ORCL", 115.01, epoch_ms - 20)
    trades.record("ORCL", 114.90, epoch_ms - 10)
    trades.record("ORCL", 190.00, epoch_ms - 121_000)
    trades.record("ORCL", 200.00, epoch_ms + 11_000)
    trades.record("ORCL", float("inf"), epoch_ms)
    low, high = trades.take()["ORCL"]

    assert low == (114.50, _NOW - dt.timedelta(milliseconds=30))
    assert high == (115.01, _NOW - dt.timedelta(milliseconds=20))
    assert trades.take() == {}


def test_quote_budget_rotates_over_every_symbol_on_cron_cadence():
    all_symbols = {f"S{index:02}" for index in range(30)}
    windows = [worker._poll_window(all_symbols, 12, _NOW + dt.timedelta(minutes=5 * slot), 300)
               for slot in range(3)]
    assert sorted(map(len, windows)) == [6, 12, 12]
    assert set().union(*windows) == all_symbols


def test_weekend_reconciliation_only_requests_crypto(monkeypatch):
    calls = []
    monkeypatch.setattr(worker.finnhub, "fetch_alert_quote", lambda symbol: calls.append(symbol))
    monkeypatch.setattr(worker.yahoo, "fetch_alert_quote", lambda symbol: calls.append(symbol))
    monkeypatch.setattr(worker.coingecko, "fetch_alert_quotes", lambda _: {})
    assert worker.reconcile_prices(now=_NOW - dt.timedelta(days=1), symbols={
        "stock": {"ORCL"}, "crypto": {"bitcoin"},
    }) == 0
    assert calls == []


def test_live_worker_processes_trade_and_discord_while_email_is_blocked(monkeypatch):
    worker_stop = Event()
    socket_closed = Event()
    email_started = Event()
    email_release = Event()
    email_finished = Event()
    hit = Event()
    discord_sent = Event()

    class Socket:
        def __init__(self, symbols, on_trade):
            self.symbols = symbols
            self.on_trade = on_trade

        def connect(self):
            if self.symbols == ["ORCL"]:
                self.on_trade("ORCL", 115.01, int(_NOW.timestamp() * 1000))
            socket_closed.wait(5)

        def close(self):
            socket_closed.set()

    def evaluate(kind, symbol, price, stamp, **_):
        if (kind, symbol, price, stamp) == ("stock", "ORCL", 115.01, _NOW):
            hit.set()
        return 1

    def drain(*, limit, channel):
        if channel == "email":
            email_started.set()
            email_release.wait(5)
            email_finished.set()
        elif channel == "discord" and hit.is_set():
            discord_sent.set()

    monkeypatch.setattr(worker, "_now", lambda: _NOW)
    monkeypatch.setattr(worker, "active_symbols", lambda: {"stock": {"ORCL"}, "crypto": set()})
    monkeypatch.setattr(worker, "FinnhubWSClient", Socket)
    monkeypatch.setattr(worker, "evaluate_quote", evaluate)
    monkeypatch.setattr(worker, "reconcile_prices", lambda **_: 0)
    monkeypatch.setattr(worker, "drain_deliveries", drain)

    thread = Thread(target=worker.run_worker, args=(worker_stop,))
    thread.start()
    try:
        assert email_started.wait(3)
        assert hit.wait(3)
        assert discord_sent.wait(3)
        assert not email_finished.is_set()
    finally:
        worker_stop.set()
        email_release.set()
        thread.join(3)
    assert not thread.is_alive()
    assert socket_closed.is_set()
