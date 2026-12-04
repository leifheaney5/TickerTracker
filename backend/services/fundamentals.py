import logging
import cache
from display_cache import DisplayCache
from mock import mock_fundamentals
from providers.yahoo import fetch_fundamentals
from providers import finnhub as _finnhub

logger = logging.getLogger(__name__)
_FUNDAMENTALS_TTL = 3600
_display = DisplayCache(
    name="display-fundamentals", ttl=_FUNDAMENTALS_TTL, max_age=3 * 86400, workers=3, capacity=15,
)


def _fetch(sym):
    """Real fundamentals, Yahoo first (richest), Finnhub free tier as a real
    fallback when Yahoo is rate-limited. Returns (data, source). Raises only if
    BOTH real sources fail — the caller then serves mock as a last resort."""
    try:
        return fetch_fundamentals(sym), "yahoo"
    except Exception as e:
        logger.info("yahoo fundamentals failed for %s (%s); trying finnhub", sym, e)
        return _finnhub.fetch_fundamentals(sym), "finnhub"


def get_fundamentals(sym):
    """Return (data, source, stale). `stale` is True when a cached value is served
    because a live refresh failed (stale-while-error)."""
    try:
        (val, src), stale = cache.cached(f"fund:{sym}", _FUNDAMENTALS_TTL, lambda: _fetch(sym))
        return val, (src if not stale else f"{src}-cache"), stale
    except Exception as e:
        logger.warning("fundamentals fallback to mock for %s: %s", sym, e)
        return mock_fundamentals(sym), "mock", False


def _fetch_display(sym):
    try:
        return fetch_fundamentals(sym, timeout=2, retry=0), "yahoo"
    except Exception:
        return _finnhub.fetch_fundamentals(sym, timeout=2), "finnhub"


def display_fundamentals(syms, *, wait_for):
    keys = {sym: f"fund:{sym}" for sym in syms}
    results = _display.collect(
        {key: lambda sym=sym: _fetch_display(sym) for sym, key in keys.items()},
        wait_for=wait_for,
    )
    return {sym: results[key] for sym, key in keys.items() if key in results}
