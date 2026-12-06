import pytest
import providers.finnhub as fh

def test_fetch_news_drops_api_urls(monkeypatch):
    rows = [
        {"headline": "Real article", "url": "https://example.com/a", "source": "X", "datetime": 1700000000},
        {"headline": "API url", "url": "https://finnhub.io/api/news?id=9", "source": "Y", "datetime": 0},
        {"headline": "No url", "url": "", "source": "Z", "datetime": 0},
    ]
    class R:
        ok = True
        def raise_for_status(self): pass
        def json(self): return rows
    monkeypatch.setattr(fh, "_key", lambda: "k")
    monkeypatch.setattr(fh.requests, "get", lambda *a, **k: R())
    out = fh.fetch_news("AAPL")
    urls = [x["url"] for x in out]
    assert "https://example.com/a" in urls
    assert all("finnhub.io/api" not in u for u in urls)
    assert all(u for u in urls)  # no empty urls
    article = next(row for row in out if row["url"] == "https://example.com/a")
    assert article["published_at"] == "2023-11-14T22:13:20Z"
    assert article["retrieved_at"].endswith("Z")
    assert article["datetime"] != article["published_at"]  # relative label remains for the UI


def test_fetch_news_keeps_unknown_publication_time_unknown(monkeypatch):
    rows = [{"headline": "Untimed article", "url": "https://example.com/a",
             "source": "X", "datetime": None}]

    class R:
        def raise_for_status(self): pass
        def json(self): return rows

    monkeypatch.setattr(fh, "_key", lambda: "k")
    monkeypatch.setattr(fh.requests, "get", lambda *a, **k: R())

    article = fh.fetch_news("AAPL")[0]

    assert article["published_at"] is None
    assert article["datetime"] == "recently"
    assert article["retrieved_at"].endswith("Z")


@pytest.mark.parametrize("value", [None, 0, True, float("nan"), 10**10000],
                         ids=["missing", "epoch", "boolean", "nan", "oversized"])
def test_invalid_unix_timestamps_remain_unknown(value):
    assert fh._utc_iso(value) is None
    assert fh._ago(value) == "recently"
