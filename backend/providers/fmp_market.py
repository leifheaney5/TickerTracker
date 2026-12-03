"""Exchange-wide US stock reference and quotes from Financial Modeling Prep."""

import math
import os
import re

import requests


EXCHANGES = ("NASDAQ", "NYSE", "AMEX")
_BASE = "https://financialmodelingprep.com/stable"
_PAGE_SIZE = 1000
_MAX_PAGES = 50
_SYMBOL = re.compile(r"[A-Z0-9.\-]{1,12}")


class FMPMarketError(RuntimeError):
    """A provider error that is safe to expose to application logs."""


def configured() -> bool:
    return bool(os.environ.get("FMP_API_KEY", "").strip())


def _get_rows(endpoint: str, exchange: str, params: dict) -> list:
    if exchange not in EXCHANGES:
        raise ValueError("Unsupported stock exchange")
    key = os.environ.get("FMP_API_KEY", "").strip()
    if not key:
        raise FMPMarketError("FMP market data is not configured")
    try:
        response = requests.get(
            f"{_BASE}/{endpoint}",
            params={"exchange": exchange, **params, "apikey": key},
            timeout=(5, 20),
            allow_redirects=False,
        )
    except requests.RequestException:
        # Requests exceptions may retain the URL with the API key.
        raise FMPMarketError("FMP market request failed") from None

    if response.status_code != 200:
        raise FMPMarketError(f"FMP market request returned HTTP {response.status_code}")
    try:
        rows = response.json()
    except ValueError:
        raise FMPMarketError("FMP market response could not be decoded") from None
    if not isinstance(rows, list):
        raise FMPMarketError("FMP market response had an unexpected format")
    return rows


def _text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def _number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        return float(value) if math.isfinite(value) else None
    except OverflowError:
        return None


def _positive(value: object) -> float | None:
    number = _number(value)
    return number if number is not None and number > 0 else None


def fetch_listings(exchange: str) -> list[dict]:
    """Fetch every active, non-fund stock listing, including distinct share classes."""
    listings = {}
    seen_symbols = set()
    for page in range(_MAX_PAGES):
        rows = _get_rows(
            "company-screener",
            exchange,
            {
                "isActivelyTrading": "true",
                "isEtf": "false",
                "isFund": "false",
                "includeAllShareClasses": "true",
                "limit": _PAGE_SIZE,
                "page": page,
            },
        )
        if not rows:
            if not listings:
                raise FMPMarketError("FMP returned no stock listings")
            return list(listings.values())

        page_symbols = set()
        for row in rows:
            if not isinstance(row, dict):
                continue
            symbol = _text(row.get("symbol")).upper()
            if symbol:
                page_symbols.add(symbol)
            reported_exchange = _text(row.get("exchangeShortName")).upper()
            if (
                not _SYMBOL.fullmatch(symbol)
                or (reported_exchange and reported_exchange != exchange)
                or row.get("isEtf") is True
                or row.get("isFund") is True
                or row.get("isActivelyTrading") is False
            ):
                continue
            listings[symbol] = {
                "symbol": symbol,
                "name": _text(row.get("companyName")) or symbol,
                "exchange": exchange,
                "sector": _text(row.get("sector")) or None,
                "industry": _text(row.get("industry")) or None,
                "market_cap": _positive(row.get("marketCap")),
            }

        if not page_symbols - seen_symbols:
            raise FMPMarketError("FMP stock listing pagination did not advance")
        seen_symbols.update(page_symbols)

    raise FMPMarketError("FMP stock listing pagination did not finish")


def fetch_quotes(exchange: str) -> list[dict]:
    """Fetch all available timestamped quotes on one exchange in one request."""
    rows = _get_rows("batch-exchange-quote", exchange, {"short": "false"})
    quotes = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        symbol = _text(row.get("symbol")).upper()
        price = _positive(row.get("price"))
        timestamp = _positive(row.get("timestamp"))
        reported_exchange = _text(row.get("exchange")).upper()
        if (
            not _SYMBOL.fullmatch(symbol)
            or (reported_exchange in EXCHANGES and reported_exchange != exchange)
            or price is None
            or timestamp is None
        ):
            continue

        # The full quote API returns epoch seconds. Guard the range used when
        # consumers convert to a UTC datetime and accept millisecond timestamps.
        if timestamp >= 100_000_000_000:
            timestamp /= 1000
        timestamp = int(timestamp)
        if not 0 < timestamp <= 253_402_300_799:
            continue

        change_pct = _number(row.get("changePercentage"))
        if change_pct is None:
            previous_close = _positive(row.get("previousClose"))
            if previous_close is None:
                continue
            change_pct = (price / previous_close - 1) * 100
        if not math.isfinite(change_pct):
            continue

        volume = _number(row.get("volume"))
        quotes.append(
            {
                "symbol": symbol,
                "price": price,
                "change_pct": change_pct,
                "volume": volume if volume is not None and volume >= 0 else None,
                "market_cap": _positive(row.get("marketCap")),
                "timestamp": timestamp,
            }
        )

    if not quotes:
        raise FMPMarketError("FMP returned no usable stock quotes")
    return quotes
