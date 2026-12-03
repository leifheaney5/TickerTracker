import traceback
from types import SimpleNamespace

import pytest
import requests

from providers import fmp_market


def _response(rows, status=200):
    return SimpleNamespace(status_code=status, json=lambda: rows)


def test_screener_pages_include_all_share_classes_and_exchange_listings(monkeypatch):
    monkeypatch.setenv("FMP_API_KEY", "fixture-key")
    called = []
    pages = [
        [
            {
                "symbol": "brk-a",
                "companyName": "Berkshire Hathaway",
                "exchange": "New York Stock Exchange",
                "exchangeShortName": "NYSE",
                "isActivelyTrading": True,
                "isEtf": False,
                "isFund": False,
                "sector": " Financial Services ",
                "industry": "Insurance",
                "marketCap": 1_200_000_000_000,
            },
            {"symbol": "INACTIVE", "isActivelyTrading": False},
        ],
        [
            {"symbol": "BRK-B", "exchangeShortName": "NYSE"},
            {"symbol": "BABA", "exchangeShortName": "NYSE", "country": "CN"},
            {"symbol": "SPY", "isEtf": True},
            {"symbol": "FUND", "isFund": True},
            {"symbol": "QQQ", "exchangeShortName": "NASDAQ"},
        ],
        [],
    ]

    def get(url, *, params, timeout, allow_redirects):
        assert url == "https://financialmodelingprep.com/stable/company-screener"
        assert params == {
            "exchange": "NYSE",
            "isActivelyTrading": "true",
            "isEtf": "false",
            "isFund": "false",
            "includeAllShareClasses": "true",
            "limit": 1000,
            "page": len(called),
            "apikey": "fixture-key",
        }
        assert timeout == (5, 20)
        assert allow_redirects is False
        called.append(params["page"])
        return _response(pages[params["page"]])

    monkeypatch.setattr(fmp_market.requests, "get", get)
    listings = fmp_market.fetch_listings("NYSE")

    assert called == [0, 1, 2]
    assert [row["symbol"] for row in listings] == ["BRK-A", "BRK-B", "BABA"]
    assert listings[0] == {
        "symbol": "BRK-A",
        "name": "Berkshire Hathaway",
        "exchange": "NYSE",
        "sector": "Financial Services",
        "industry": "Insurance",
        "market_cap": 1_200_000_000_000,
    }
    assert listings[1]["name"] == "BRK-B"
    assert listings[1]["market_cap"] is None


def test_repeated_screener_page_fails_before_claiming_complete_coverage(monkeypatch):
    monkeypatch.setattr(
        fmp_market, "_get_rows", lambda *_: [{"symbol": "AAPL", "exchangeShortName": "NASDAQ"}]
    )
    with pytest.raises(fmp_market.FMPMarketError, match="pagination did not advance"):
        fmp_market.fetch_listings("NASDAQ")


def test_exchange_quotes_keep_actual_percent_change_and_timestamps(monkeypatch):
    monkeypatch.setenv("FMP_API_KEY", "fixture-key")
    called = []

    def get(url, *, params, **kwargs):
        assert url == "https://financialmodelingprep.com/stable/batch-exchange-quote"
        assert params == {"exchange": "NASDAQ", "short": "false", "apikey": "fixture-key"}
        called.append(url)
        return _response(
            [
                {
                    "symbol": "AAPL",
                    "exchange": "NASDAQ",
                    "price": 225,
                    "changePercentage": -0.5,
                    "volume": 12_345_678,
                    "marketCap": 3_000_000_000_000,
                    "timestamp": 1_785_430_812,
                },
                {
                    "symbol": "TEST.A",
                    "price": 8,
                    "previousClose": 10,
                    "volume": -4,
                    "timestamp": 1_785_430_812_000,
                },
                {"symbol": "FLAT", "price": 20, "changePercentage": 0, "volume": 0, "timestamp": 1_785_430_812},
                # A short quote's `change` is a dollar change, not a percentage.
                {"symbol": "SHORT", "price": 5, "change": 0.15, "timestamp": 1_785_430_812},
                {"symbol": "NO-TS", "price": 5, "changePercentage": 2},
                {"symbol": "BAD-TS", "price": 5, "changePercentage": 2, "timestamp": 0.1},
                {"symbol": "BOOL", "price": True, "changePercentage": 2, "timestamp": 1_785_430_812},
                {"symbol": "NAN", "price": float("nan"), "changePercentage": 2, "timestamp": 1_785_430_812},
                {"symbol": "OTHER", "exchange": "NYSE", "price": 5, "changePercentage": 2, "timestamp": 1_785_430_812},
            ]
        )

    monkeypatch.setattr(fmp_market.requests, "get", get)
    quotes = fmp_market.fetch_quotes("NASDAQ")

    assert len(called) == 1
    assert [row["symbol"] for row in quotes] == ["AAPL", "TEST.A", "FLAT"]
    assert quotes[0] == {
        "symbol": "AAPL",
        "price": 225,
        "change_pct": -0.5,
        "volume": 12_345_678,
        "market_cap": 3_000_000_000_000,
        "timestamp": 1_785_430_812,
    }
    assert quotes[1]["change_pct"] == pytest.approx(-20)
    assert quotes[1]["timestamp"] == 1_785_430_812
    assert quotes[1]["market_cap"] is None
    assert quotes[1]["volume"] is None
    assert quotes[2]["change_pct"] == 0
    assert quotes[2]["volume"] == 0


@pytest.mark.parametrize("rows", [[], {"Error Message": "bad API key"}, [{"symbol": "AAPL", "price": 56}]])
def test_empty_or_malformed_exchange_quotes_fail_closed(monkeypatch, rows):
    monkeypatch.setenv("FMP_API_KEY", "fixture-key")
    monkeypatch.setattr(fmp_market.requests, "get", lambda *args, **kwargs: _response(rows))

    with pytest.raises(fmp_market.FMPMarketError):
        fmp_market.fetch_quotes("AMEX")


def test_missing_configuration_and_provider_errors_cannot_expose_key(monkeypatch):
    monkeypatch.delenv("FMP_API_KEY", raising=False)
    assert fmp_market.configured() is False
    with pytest.raises(fmp_market.FMPMarketError, match="not configured"):
        fmp_market.fetch_quotes("NYSE")

    monkeypatch.setenv("FMP_API_KEY", "fixture-key")
    assert fmp_market.configured() is True

    def request_failed(*args, **kwargs):
        raise requests.ConnectionError("Failed at https://example.test?apikey=fixture-key")

    monkeypatch.setattr(fmp_market.requests, "get", request_failed)
    with pytest.raises(fmp_market.FMPMarketError, match="request failed") as error:
        fmp_market.fetch_quotes("NYSE")
    assert "fixture-key" not in "".join(traceback.format_exception(error.value))

    monkeypatch.setattr(fmp_market.requests, "get", lambda *args, **kwargs: _response({}, 403))
    with pytest.raises(fmp_market.FMPMarketError, match="HTTP 403"):
        fmp_market.fetch_quotes("NYSE")
