from app import app
import cache


def test_news_route_symbol(monkeypatch):
    cache.clear()
    import services.news as news
    monkeypatch.setattr(news, "fetch_news", lambda sym: (_ for _ in ()).throw(RuntimeError("no key")))
    r = app.test_client().get("/api/news?sym=AAPL")
    assert r.status_code == 200 and r.get_json()["data"]


def test_news_mock_route_marks_timestamps_unknown(monkeypatch):
    cache.clear()
    import services.news as news
    monkeypatch.setattr(news, "fetch_news", lambda sym: (_ for _ in ()).throw(RuntimeError("offline")))

    payload = app.test_client().get("/api/news?sym=AAPL").get_json()

    assert payload["meta"]["source"] == "mock"
    assert payload["data"]
    assert all(item["published_at"] is None for item in payload["data"])
    assert all(item["retrieved_at"] is None for item in payload["data"])


def test_fresh_company_news_contract_preserves_exact_provider_timestamps(monkeypatch):
    cache.clear()
    import services.news as news
    article = {
        "source": "Reuters", "datetime": "3h ago",
        "published_at": "2026-11-15T12:00:00Z",
        "retrieved_at": "2026-11-15T15:00:03Z",
        "sentiment": "Neutral", "headline": "Company reports quarterly results",
        "url": "https://example.com/results", "symbol": "AAPL",
    }
    monkeypatch.setattr(news, "fetch_news", lambda sym: [article])

    response = app.test_client().get("/api/news?sym=AAPL")
    payload = response.get_json()

    assert response.status_code == 200
    assert payload["meta"]["source"] == "finnhub"
    assert payload["meta"]["stale"] is False
    assert payload["meta"]["fetched_at"]
    assert payload["data"] == [article]


def test_news_route_marks_stale_provider_cache(monkeypatch):
    import services.news as news
    monkeypatch.setattr(news.cache, "cached", lambda key, ttl, producer: ([{
        "source": "Reuters", "datetime": "4h ago", "published_at": "2026-11-15T12:00:00Z",
        "retrieved_at": "2026-11-15T12:01:00Z", "sentiment": "Bullish",
        "headline": "Quarterly results", "url": "https://example.com/news", "symbol": "AAPL",
    }], True))

    payload = app.test_client().get("/api/news?sym=AAPL").get_json()

    assert payload["meta"]["source"] == "finnhub"
    assert payload["meta"]["stale"] is True


def test_news_route_uses_market_freshness_when_company_cache_is_empty(monkeypatch):
    import services.news as news
    market_row = {
        "source": "Reuters", "datetime": "5m ago", "published_at": "2026-11-15T12:00:00Z",
        "retrieved_at": "2026-11-15T12:01:00Z", "sentiment": "Neutral",
        "headline": "Markets open higher", "url": "https://example.com/market", "symbol": "MKT",
    }
    calls = []

    def cached(key, ttl, producer):
        calls.append(key)
        return ([], True) if key == "news:AAPL" else ([market_row], False)

    monkeypatch.setattr(news.cache, "cached", cached)
    payload = app.test_client().get("/api/news?sym=AAPL").get_json()

    assert calls == ["news:AAPL", "news:MARKET"]
    assert payload["meta"]["stale"] is False
    assert payload["data"][0]["symbol"] == "MKT"


def test_company_and_market_news_use_documented_ten_minute_cache(monkeypatch):
    import services.news as news
    calls = []

    def cached(key, ttl, producer):
        calls.append((key, ttl))
        if key == "news:AAPL":
            return [], False
        return ([{"source": "Reuters", "headline": key, "url": f"https://example.com/{key}"}], False)

    monkeypatch.setattr(news.cache, "cached", cached)
    news.get_news_with_status("AAPL")
    news.get_news_with_status(None)

    assert calls == [
        ("news:AAPL", 600),
        ("news:MARKET", 600),
        ("news:MARKET", 600),
    ]


def test_legacy_news_consumers_fail_closed_on_stale_cache(monkeypatch):
    import services.news as news
    monkeypatch.setattr(news, "get_news_with_status", lambda sym=None: ([{"headline": "old"}], "finnhub", True))

    assert news.get_news("AAPL") == ([], "finnhub")


def test_news_route_market(monkeypatch):
    cache.clear()
    import services.news as news
    monkeypatch.setattr(news, "fetch_news", lambda sym: (_ for _ in ()).throw(RuntimeError("no key")))
    r = app.test_client().get("/api/news?market=1")
    assert r.status_code == 200 and r.get_json()["data"]


def test_ratings_route(monkeypatch):
    cache.clear()
    import services.ratings as ratings
    monkeypatch.setattr(ratings, "fetch_ratings", lambda sym: (_ for _ in ()).throw(RuntimeError("no key")))
    r = app.test_client().get("/api/ratings/AAPL")
    d = r.get_json()["data"]
    assert d["target"]["low"] <= d["target"]["high"]


def test_ratings_invalid_symbol():
    assert app.test_client().get("/api/ratings/TOO_LONG_SYMBOL_X").status_code == 400
