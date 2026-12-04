from threading import Event
import time

import cache
from app import app
from display_cache import DisplayCache
from services import quotes


def test_expired_snapshot_returns_while_a_single_refresh_runs():
    key = "test:interactive-shared"
    cache.cached(key, 0, lambda: {"price": 123})
    display = DisplayCache(name="test", ttl=0, max_age=3600, workers=1, capacity=1)
    started = Event()
    release = Event()
    calls = []

    def refresh():
        calls.append(key)
        started.set()
        assert release.wait(3)
        return {"price": 124}

    try:
        first = display.collect({key: refresh}, wait_for=1.0)[key]
        assert first.value == {"price": 123} and first.stale
        assert started.wait(1)
        second = display.collect({key: refresh}, wait_for=1.0)[key]
        assert second.fetched_at == first.fetched_at
        assert calls == [key]
    finally:
        release.set()


def test_cold_display_wait_is_bounded_and_allows_partial_results():
    display = DisplayCache(name="test-partial", ttl=60, max_age=3600, workers=2, capacity=2)
    release = Event()

    def slow():
        release.wait(3)
        return "real"

    start = time.monotonic()
    try:
        result = display.collect({"test:fast": lambda: "real", "test:slow": slow}, wait_for=0.1)
        assert result["test:fast"].value == "real"
        assert "test:slow" not in result
        assert time.monotonic() - start < 1
    finally:
        release.set()


def test_home_and_ticker_reuse_only_real_display_quotes(monkeypatch):
    def provider(symbol, **kwargs):
        if symbol != "SPY":
            raise RuntimeError("market provider unavailable")
        return {"price": 123, "change_pct": 1}

    monkeypatch.setattr(quotes.finnhub, "fetch_quote", provider)
    monkeypatch.setattr(quotes, "yahoo_quote", lambda *args, **kwargs: provider(*args, **kwargs))
    cache.clear()
    client = app.test_client()
    home = client.get("/api/market/home-quotes?sample=0").get_json()
    ticker = client.get("/api/quotes?display=1&syms=SPY").get_json()
    assert list(home["data"]["quotes"]) == ["SPY"]
    assert ticker["data"]["quotes"] == home["data"]["quotes"]
    assert ticker["meta"]["fetched_at"] == home["data"]["quotes"]["SPY"]["quote_fetched_at"]
    assert cache.local_snapshot("quote:SPY") is None


def test_versioned_assets_are_immutable_and_html_bootstraps_market_map(tmp_path, monkeypatch):
    monkeypatch.setattr("app._FRONTEND_DIST", str(tmp_path))
    monkeypatch.delenv("FMP_API_KEY", raising=False)
    (tmp_path / "index.html").write_text("<html><head></head><body></body></html>", encoding="utf-8")
    assets = tmp_path / "assets"
    assets.mkdir()
    (assets / "index-aBcd_125.js").write_text("void 0", encoding="utf-8")
    (tmp_path / "sw.js").write_text("void 0", encoding="utf-8")
    client = app.test_client()
    asset = client.get("/assets/index-aBcd_125.js")
    assert asset.cache_control.immutable
    assert asset.cache_control.max_age == 31_536_000
    assert not client.get("/sw.js").cache_control.immutable
    dashboard = client.get("/dashboard")
    assert b'<meta name="market-map-provider" content="finviz">' in dashboard.data
    assert not dashboard.cache_control.immutable
