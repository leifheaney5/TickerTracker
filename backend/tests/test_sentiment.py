"""Tests for watchlist_sentiment() in services.news."""


def test_bullish_majority(monkeypatch):
    def fake_get_news(sym=None):
        if sym == "AAPL":
            return [{"sentiment": "Bullish", "symbol": "AAPL"},
                    {"sentiment": "Bullish", "symbol": "AAPL"},
                    {"sentiment": "Bullish", "symbol": "AAPL"},
                    {"sentiment": "Bearish", "symbol": "AAPL"}], "finnhub", False
        if sym == "MSFT":
            return [{"sentiment": "Bullish", "symbol": "MSFT"},
                    {"sentiment": "Bullish", "symbol": "MSFT"}], "finnhub", False
        return [], "finnhub", False
    monkeypatch.setattr("services.news.get_news_with_status", fake_get_news)
    from services.news import watchlist_sentiment
    result = watchlist_sentiment(["AAPL", "MSFT"])
    assert {key: result[key] for key in ("bullish", "bearish", "neutral", "total", "mood")} == {
        "bullish": 5, "bearish": 1, "neutral": 0, "total": 6, "mood": "Bullish"
    }
    assert result["coverage"] == [
        {"symbol": "AAPL", "status": "available", "source": "finnhub",
         "ticker_articles": 4, "market_fallback_articles": 0, "stale_articles": 0},
        {"symbol": "MSFT", "status": "available", "source": "finnhub",
         "ticker_articles": 2, "market_fallback_articles": 0, "stale_articles": 0},
    ]


def test_empty_returns_neutral(monkeypatch):
    from services.news import watchlist_sentiment
    result = watchlist_sentiment([])
    assert {key: result[key] for key in ("bullish", "bearish", "neutral", "total", "mood")} == {
        "bullish": 0, "bearish": 0, "neutral": 0, "total": 0, "mood": "Neutral"
    }
    assert result["coverage"] == []


def test_market_fallback_is_reported_but_not_counted_for_ticker(monkeypatch):
    monkeypatch.setattr("services.news.get_news_with_status", lambda sym=None: ([
        {"sentiment": "Bullish", "symbol": "MKT"},
        {"sentiment": "Bearish", "symbol": "NVDA"},
    ], "finnhub", False))
    from services.news import watchlist_sentiment

    result = watchlist_sentiment(["NVDA"])

    assert (result["bullish"], result["bearish"], result["total"]) == (0, 1, 1)
    assert result["coverage"] == [{
        "symbol": "NVDA", "status": "available", "source": "finnhub",
        "ticker_articles": 1, "market_fallback_articles": 1, "stale_articles": 0,
    }]


def test_market_only_fallback_reports_no_ticker_results(monkeypatch):
    monkeypatch.setattr("services.news.get_news_with_status", lambda sym=None: ([
        {"sentiment": "Bullish", "symbol": "MKT"},
    ], "finnhub", False))
    from services.news import watchlist_sentiment

    result = watchlist_sentiment(["NVDA"])

    assert (result["bullish"], result["bearish"], result["neutral"], result["total"]) == (0, 0, 0, 0)
    assert result["coverage"] == [{
        "symbol": "NVDA", "status": "no_results", "source": "finnhub",
        "ticker_articles": 0, "market_fallback_articles": 1, "stale_articles": 0,
    }]


def test_mock_rows_are_never_counted_as_provider_sentiment(monkeypatch):
    monkeypatch.setattr("services.news.get_news_with_status", lambda sym=None: ([
        {"sentiment": "Bullish", "symbol": sym},
    ], "mock", False))
    from services.news import watchlist_sentiment

    result = watchlist_sentiment(["NVDA"])

    assert (result["bullish"], result["bearish"], result["neutral"], result["total"]) == (0, 0, 0, 0)
    assert result["coverage"] == [{
        "symbol": "NVDA", "status": "unavailable", "source": "mock",
        "ticker_articles": 0, "market_fallback_articles": 0, "stale_articles": 0,
    }]


def test_duplicate_symbols_only_count_once(monkeypatch):
    monkeypatch.setattr("services.news.get_news_with_status", lambda sym=None: ([
        {"sentiment": "Bearish", "symbol": sym},
    ], "finnhub", False))
    from services.news import watchlist_sentiment

    result = watchlist_sentiment(["NVDA", "nvda"])

    assert (result["bearish"], result["total"]) == (1, 1)
    assert [row["symbol"] for row in result["coverage"]] == ["NVDA"]


def test_sentiment_api_does_not_claim_single_provider(monkeypatch):
    import app as app_module

    monkeypatch.setattr(app_module, "watchlist_sentiment", lambda syms: {
        "bullish": 0, "bearish": 0, "neutral": 0, "total": 0, "mood": "Neutral",
        "stale": False,
        "coverage": [{
            "symbol": "NVDA", "status": "unavailable", "source": "mock",
            "ticker_articles": 0, "market_fallback_articles": 0, "stale_articles": 0,
        }],
    })

    response = app_module.app.test_client().get("/api/sentiment?syms=NVDA")
    payload = response.get_json()

    assert response.status_code == 200
    assert payload["meta"]["source"] == "composite"
    assert payload["meta"]["stale"] is False
    assert payload["data"]["coverage"][0]["source"] == "mock"
    assert payload["data"]["coverage"][0]["status"] == "unavailable"


def test_stale_provider_headlines_are_reported_but_not_scored(monkeypatch):
    monkeypatch.setattr("services.news.get_news_with_status", lambda sym=None: ([
        {"sentiment": "Bullish", "symbol": sym},
    ], "finnhub", True))
    from services.news import watchlist_sentiment

    result = watchlist_sentiment(["NVDA"])

    assert (result["bullish"], result["bearish"], result["neutral"], result["total"]) == (0, 0, 0, 0)
    assert result["stale"] is True
    assert result["coverage"] == [{
        "symbol": "NVDA", "status": "stale", "source": "finnhub",
        "ticker_articles": 0, "market_fallback_articles": 0, "stale_articles": 1,
    }]


def test_fresh_market_fallback_is_scored_as_no_ticker_result_not_stale(monkeypatch):
    monkeypatch.setattr("services.news.get_news_with_status", lambda sym=None: ([
        {"sentiment": "Bullish", "symbol": "MKT"},
    ], "finnhub", False))
    from services.news import watchlist_sentiment

    result = watchlist_sentiment(["NVDA"])

    assert result["stale"] is False
    assert result["total"] == 0
    assert result["coverage"][0]["status"] == "no_results"
    assert result["coverage"][0]["market_fallback_articles"] == 1


def test_stale_sentiment_is_marked_in_envelope(monkeypatch):
    import app as app_module
    monkeypatch.setattr(app_module, "watchlist_sentiment", lambda syms: {
        "bullish": 0, "bearish": 0, "neutral": 0, "total": 0, "mood": "Neutral",
        "stale": True, "coverage": [],
    })

    payload = app_module.app.test_client().get("/api/sentiment?syms=NVDA").get_json()

    assert payload["meta"]["stale"] is True
