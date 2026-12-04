import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time as dt_time
try:
    from zoneinfo import ZoneInfo
except ImportError:
    ZoneInfo = None

import cache
from display_cache import DisplayCache, snapshot_time
from mock import mock_quote
from providers.yahoo import fetch_quote as yahoo_quote
from providers import finnhub

logger = logging.getLogger(__name__)
_QUOTE_TTL = 60
_display = DisplayCache(
    name="display-quotes", ttl=_QUOTE_TTL, max_age=15 * 60, workers=8, capacity=36,
)
_ticker_display = DisplayCache(
    name="display-ticker-quote", ttl=_QUOTE_TTL, max_age=15 * 60, workers=2, capacity=8,
)

HOME_BENCHMARKS = ("SPY", "QQQ", "DIA", "IWM")
HOME_SAMPLE = (
    "MSFT", "AAPL", "NVDA", "AVGO", "ORCL", "CRM", "GOOGL", "META", "AMZN", "TSLA",
    "WMT", "PG", "LLY", "UNH", "JPM", "V", "GE", "CAT", "XOM", "CVX", "NEE",
    "SO", "PLD", "AMT", "LIN", "SHW",
)


def _provider_quote(sym, *, timeout=None):
    options = {} if timeout is None else {"timeout": timeout}
    try:
        return finnhub.fetch_quote(sym, **options), "finnhub"
    except Exception as exc:
        # A provider exception can include a request URL with credentials.
        status = getattr(getattr(exc, "response", None), "status_code", None)
        reason = f"HTTP {status}" if isinstance(status, int) else type(exc).__name__
        logger.info("Finnhub quote miss for %s (%s); trying Yahoo", sym, reason)
        if timeout is not None:
            options["retry"] = 0
        return yahoo_quote(sym, **options), "yahoo"


def _fetch_one(sym, allow_mock=True):
    """Return a cached quote, falling back to mock only when requested."""
    try:
        (val, source), stale = cache.cached(f"quote:{sym}", _QUOTE_TTL, lambda: _provider_quote(sym))
        return sym, val, source, stale
    except Exception as exc:
        if not allow_mock:
            logger.warning("No provider quote available for price alerts for %s", sym)
            return sym, None, None, False
        logger.warning("quote fallback to mock for %s (%s)", sym, type(exc).__name__)
        return sym, mock_quote(sym), "mock", False


def get_quotes(syms, *, allow_mock=True):
    """Fetch all symbols CONCURRENTLY. Returns (quotes_dict, overall_source).
    overall_source is 'mock' only if EVERY symbol fell back to mock (so the UI
    can flag stale/unavailable data). With allow_mock=False, omit unavailable
    symbols and return 'unavailable' if no providers returned real data."""
    out = {}
    sources = set()
    if not syms:
        return out, "finnhub"
    with ThreadPoolExecutor(max_workers=min(10, len(syms))) as ex:
        for sym, val, source, stale in ex.map(lambda symbol: _fetch_one(symbol, allow_mock), syms):
            if val is not None:
                out[sym] = {**val, "quote_source": source, "quote_stale": stale}
                sources.add(source)
    real = [s for s in sources if s != "mock"]
    overall = real[0] if real else "mock" if allow_mock else "unavailable"
    return out, overall


def _verified_display_quote(sym):
    quote, source = _provider_quote(sym, timeout=2)
    price = quote.get("price")
    change = quote.get("change_pct")
    if (not isinstance(price, (int, float)) or not math.isfinite(price) or price <= 0
            or not isinstance(change, (int, float)) or not math.isfinite(change)):
        raise ValueError("Invalid provider quote")
    return quote, source


def get_display_quotes(syms, *, wait_for=0.8, primary=False):
    # Quote refreshes for interactive displays are independent of legacy
    # fresh-only alert consumers and their provider retry policy.
    keys = {sym: f"display-quote:{sym}" for sym in syms}
    pool = _ticker_display if primary else _display
    results = pool.collect(
        {key: lambda sym=sym: _verified_display_quote(sym)
         for sym, key in keys.items()},
        wait_for=wait_for,
    )
    quotes = {}
    sources = set()
    fetched_at = None
    stale = False
    for sym, key in keys.items():
        snapshot = results.get(key)
        if snapshot is None:
            continue
        quote, source = snapshot.value
        quotes[sym] = {
            **quote,
            "quote_source": source,
            "quote_stale": snapshot.stale,
            "quote_fetched_at": snapshot_time(snapshot.fetched_at),
        }
        sources.add(source)
        fetched_at = max(fetched_at or 0, snapshot.fetched_at)
        stale |= snapshot.stale
    source = next(iter(sources)) if len(sources) == 1 else "mixed" if sources else "unavailable"
    return quotes, source, stale, fetched_at


def get_market_status():
    try:
        tz = ZoneInfo("America/New_York") if ZoneInfo else None
        now = datetime.now(tz)
        if now.weekday() >= 5:
            return "Closed (Weekend)"
        t = now.time()
        if dt_time(9, 30) <= t <= dt_time(16, 0):
            return "Market Open"
        return "Pre-Market" if t < dt_time(9, 30) else "After-Hours"
    except Exception:
        return "Unknown"
