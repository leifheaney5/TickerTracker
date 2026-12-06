"""When a symbol has no company-news, get_news falls back to market news."""
import cache
import services.news as news_svc


def test_symbol_with_no_news_falls_back_to_market(monkeypatch):
    cache.clear()
    market_items = [{"headline": "Market mover", "url": "https://ex.com/a",
                     "source": "X", "datetime": "1h ago", "sentiment": "Neutral",
                     "symbol": "MKT"}]

    def fake_fetch(sym=None):
        return [] if sym else list(market_items)

    monkeypatch.setattr(news_svc, "fetch_news", fake_fetch)
    items, source = news_svc.get_news("NVDA")
    assert source == "finnhub"
    assert items[0]["headline"] == market_items[0]["headline"]  # empty company news -> market news
    assert items[0]["symbol"] == "MKT"
    assert items[0]["published_at"] is None
    assert items[0]["retrieved_at"] is None


def test_symbol_with_news_keeps_its_own(monkeypatch):
    cache.clear()
    sym_items = [{"headline": "NVDA thing", "url": "https://ex.com/n",
                  "source": "Y", "datetime": "2h ago", "sentiment": "Bullish",
                  "symbol": "NVDA"}]
    monkeypatch.setattr(news_svc, "fetch_news",
                        lambda sym=None: list(sym_items) if sym else [])
    items, source = news_svc.get_news("NVDA")
    assert items[0]["headline"] == sym_items[0]["headline"]  # has its own news, no fallback
    assert items[0]["published_at"] is None
    assert items[0]["retrieved_at"] is None


def test_market_news_unaffected(monkeypatch):
    cache.clear()
    market = [{"headline": "m", "url": "https://ex.com/m", "source": "Z",
               "datetime": "1h ago", "sentiment": "Neutral", "symbol": "MKT"}]
    monkeypatch.setattr(news_svc, "fetch_news",
                        lambda sym=None: market if sym is None else [])
    items, _ = news_svc.get_news(None)
    assert items[0]["headline"] == market[0]["headline"]
    assert items[0]["symbol"] == "MKT"
    assert items[0]["published_at"] is None
    assert items[0]["retrieved_at"] is None
