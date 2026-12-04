import logging
import time
import cache
from display_cache import DisplayCache
from mock import mock_history
from providers.yahoo import fetch_history

logger = logging.getLogger(__name__)
_HISTORY_TTL = 3600
_display = DisplayCache(
    name="display-history", ttl=_HISTORY_TTL, max_age=3 * 86400, workers=4, capacity=18,
)
_chart_display = DisplayCache(
    name="display-chart", ttl=_HISTORY_TTL, max_age=3 * 86400, workers=2, capacity=8,
)


def _fetch_with_retry(sym, tf, tries=3):
    """Yahoo's unauthenticated endpoints rate-limit (429) under load. A couple of
    short backoff retries rides out transient throttling so we keep serving REAL
    candles instead of falling through to mock."""
    last = None
    for i in range(tries):
        try:
            return fetch_history(sym, tf)
        except Exception as e:
            last = e
            if i < tries - 1:
                time.sleep(0.4 * (i + 1))
    raise last


def get_history(sym, tf):
    """Return (bars, source, stale). On a live-refresh failure with a prior cached
    value, serve that value (stale-while-error) rather than fabricated mock bars."""
    try:
        val, stale = cache.cached(f"hist:{sym}:{tf}", _HISTORY_TTL,
                                  lambda: _fetch_with_retry(sym, tf))
        return val, ("yahoo" if not stale else "yahoo-cache"), stale
    except Exception as e:
        logger.warning("history fallback to mock for %s/%s: %s", sym, tf, e)
        return mock_history(sym, tf), "mock", False


def display_history(syms, tf, *, wait_for, primary=False):
    # The interactive path requests only real candles and does not compound
    # Yahoo retries. The synchronous path retains its previous retry policy.
    keys = {sym: f"hist:{sym}:{tf}" for sym in syms}
    pool = _chart_display if primary else _display
    results = pool.collect(
        {key: lambda sym=sym: fetch_history(sym, tf, timeout=2, retry=0)
         for sym, key in keys.items()},
        wait_for=wait_for,
    )
    return {sym: results[key] for sym, key in keys.items() if key in results}
