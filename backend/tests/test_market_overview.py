from collections import Counter
from datetime import datetime, timezone
from types import SimpleNamespace

import cache
import pytest

from app import app
from providers import fmp_market
from services import market_overview


_STAMP = datetime(2026, 12, 3, 16, 30, tzinfo=timezone.utc).timestamp()


def listing(symbol, exchange, sector="Technology", cap=100_000):
    return {
        "symbol": symbol, "name": f"{symbol} Company", "exchange": exchange,
        "sector": sector, "industry": sector, "market_cap": cap,
    }


def quote(symbol, change, stamp=_STAMP, price=12, volume=100, cap=None):
    return {
        "symbol": symbol, "price": price, "change_pct": change,
        "volume": volume, "timestamp": stamp, "market_cap": cap,
    }


@pytest.fixture
def market_fixture(monkeypatch):
    cache.clear()
    monkeypatch.setattr(cache, "_get_redis", lambda: None)
    clock = SimpleNamespace(now=_STAMP + 30)
    time_source = SimpleNamespace(time=lambda: clock.now)
    monkeypatch.setattr(cache, "time", time_source)
    monkeypatch.setattr(market_overview, "time", time_source)
    monkeypatch.setattr(fmp_market, "configured", lambda: True)

    listings = {
        "NASDAQ": [
            listing("AAA", "NASDAQ"),
            listing("AAANQ", "NASDAQ"),
            listing("CAPLESS", "NASDAQ", cap=None),
        ],
        "NYSE": [listing("BBB", "NYSE", "Energy"), listing("OLD", "NYSE", "Energy")],
        "AMEX": [listing("CCC", "AMEX", "Energy")],
    }
    quotes = {
        "NASDAQ": [quote("AAA", 3, cap=120_000), quote("UNLISTED", 99), quote("AAA", -9, _STAMP - 20)],
        "NYSE": [quote("BBB", -2, _STAMP - 10, volume=500), quote("OLD", 45, _STAMP - 86400)],
        "AMEX": [quote("CCC", 0, _STAMP - 15, volume=None)],
    }
    calls = Counter()

    def fetch(dataset, values, venue):
        calls[(dataset, venue)] += 1
        result = values[venue]
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(fmp_market, "fetch_listings", lambda v: fetch("listings", listings, v))
    monkeypatch.setattr(fmp_market, "fetch_quotes", lambda v: fetch("quotes", quotes, v))
    yield listings, quotes, calls, clock
    cache.clear()


def test_views_share_snapshot_and_keep_missing_quotes_honest(market_fixture):
    _, _, calls, _ = market_fixture
    with app.test_client() as client:
        summary = client.get("/api/market/overview").get_json()
        heatmap = client.get("/api/market/map").get_json()
        directory = client.get("/api/market/stocks").get_json()
        energy = client.get("/api/market/stocks?sector=Energy&search=old").get_json()
        listed_scope = client.get("/api/market/overview?exchange=nyse").get_json()

    assert summary["meta"]["source"] == "fmp"
    assert not summary["meta"]["stale"]
    assert summary["data"]["status"] == "ready"
    assert summary["data"]["breadth"] == {
        "advancing": 1, "declining": 1, "flat": 1, "total": 3, "universeSize": 6,
    }
    assert summary["data"]["sessionDate"] == "2026-12-03"
    assert summary["data"]["asOf"] == "2026-12-03T16:30:00+00:00"
    assert summary["data"]["gainers"][0]["change_pct"] == 3
    assert summary["data"]["losers"][0]["symbol"] == "BBB"
    assert summary["data"]["mostActive"][0]["symbol"] == "BBB"
    assert summary["data"]["volumeCoverage"] == 2
    assert summary["data"]["exchangeCoverage"] == [
        {"exchange": "NASDAQ", "listed": 3, "quoted": 1, "available": True},
        {"exchange": "NYSE", "listed": 2, "quoted": 1, "available": True},
        {"exchange": "AMEX", "listed": 1, "quoted": 1, "available": True},
    ]
    assert summary["data"]["sectors"][0] == {
        "name": "Energy", "count": 3, "quoted": 2, "marketCap": 300_000, "changePct": -1,
    }
    assert heatmap["data"]["total"] == directory["data"]["total"] == 6
    assert len(heatmap["data"]["items"]) == 5
    assert heatmap["data"]["items"][0] == {
        "symbol": "AAA", "sector": "Technology", "market_cap": 120_000, "change_pct": 3,
    }
    assert energy["data"]["total"] == 1
    assert energy["data"]["items"][0]["symbol"] == "OLD"
    assert energy["data"]["items"][0]["price"] is None
    assert energy["data"]["items"][0]["volume"] is None
    assert listed_scope["data"]["breadth"]["universeSize"] == 2
    assert listed_scope["data"]["asOf"] == "2026-12-03T16:29:50+00:00"
    assert set(calls.values()) == {1}
    assert len(calls) == 6


def test_one_exchange_failure_labels_partial_coverage(market_fixture):
    _, quotes, _, _ = market_fixture
    quotes["NYSE"] = fmp_market.FMPMarketError("Venue unavailable")

    summary = market_overview.summarize(market_overview.get_snapshot())
    assert summary["status"] == "partial"
    assert summary["exchangeCoverage"][1] == {
        "exchange": "NYSE", "listed": 2, "quoted": 0, "available": False,
    }
    assert summary["breadth"]["total"] == 2
    assert summary["breadth"]["universeSize"] == 6
    assert summary["losers"] == []


def test_total_failure_uses_bounded_stale_snapshot(market_fixture):
    _, quotes, calls, clock = market_fixture
    with app.test_client() as client:
        initial = client.get("/api/market/overview").get_json()
        clock.now += market_overview._SNAPSHOT_TTL + 1
        for exchange in market_overview.EXCHANGES:
            quotes[exchange] = fmp_market.FMPMarketError("Venue unavailable")
        stale = client.get("/api/market/overview").get_json()
        quote_calls = {k: v for k, v in calls.items() if k[0] == "quotes"}
        assert set(quote_calls.values()) == {2}
        assert client.get("/api/market/map").get_json()["meta"]["stale"]
        assert {k: v for k, v in calls.items() if k[0] == "quotes"} == quote_calls

        clock.now += market_overview._MAX_QUOTE_CACHE_AGE + 1
        expired = client.get("/api/market/overview").get_json()

    assert stale["data"]["status"] == "partial"
    assert stale["data"]["stale"] and stale["meta"]["stale"]
    assert stale["data"]["asOf"] == initial["data"]["asOf"]
    assert stale["data"]["breadth"] == initial["data"]["breadth"]
    assert expired["data"]["status"] == "unavailable"
    assert expired["data"]["asOf"] is None
    assert expired["data"]["breadth"]["total"] == 0
    assert expired["data"]["breadth"]["universeSize"] == 6


def test_pages_cover_market_beyond_the_previous_sample(market_fixture):
    listings, quotes, calls, _ = market_fixture
    listings["NASDAQ"] = [listing(f"N{i:04}", "NASDAQ") for i in range(5000)]
    quotes["NASDAQ"] = [quote(f"N{i:04}", 1 if i % 2 else -1) for i in range(5000)]

    with app.test_client() as client:
        summary = client.get("/api/market/overview?exchange=NASDAQ").get_json()["data"]
        first = client.get("/api/market/stocks?exchange=NASDAQ&page=1&limit=100").get_json()["data"]
        last = client.get("/api/market/stocks?exchange=NASDAQ&page=50&limit=100").get_json()["data"]
        heatmap = client.get("/api/market/map?exchange=NASDAQ").get_json()["data"]

    assert summary["breadth"] == {
        "advancing": 2500, "declining": 2500, "flat": 0, "total": 5000, "universeSize": 5000,
    }
    assert first["total"] == last["total"] == heatmap["total"] == 5000
    assert first["items"][0]["symbol"] == "N0000"
    assert last["items"][-1]["symbol"] == "N4999"
    assert len(heatmap["items"]) == 5000
    assert set(calls.values()) == {1}


def test_unconfigured_and_invalid_requests_do_not_call_provider(market_fixture, monkeypatch):
    _, _, calls, _ = market_fixture
    monkeypatch.setattr(fmp_market, "configured", lambda: False)

    with app.test_client() as client:
        result = client.get("/api/market/overview").get_json()
        assert result["data"]["status"] == "unconfigured"
        assert result["meta"]["source"] == "unavailable"
        assert result["data"]["breadth"]["universeSize"] == 0
        assert client.get("/api/market/map").get_json()["data"] == {"items": [], "total": 0}
        assert client.get("/api/market/stocks").get_json()["data"]["items"] == []
        assert client.get("/api/market/overview?exchange=OTC").status_code == 400
        assert client.get("/api/market/map?sector=" + "a" * 101).status_code == 400
        assert client.get("/api/market/stocks?page=0").status_code == 400
        assert client.get("/api/market/stocks?limit=101").status_code == 400
        assert client.get("/api/market/stocks?search=" + "a" * 101).status_code == 400
    assert not calls
