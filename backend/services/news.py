import logging
import cache
from mock import mock_news
from providers.finnhub import fetch_news

logger = logging.getLogger(__name__)
NEWS_CACHE_TTL_SECONDS = 600


def _with_timestamp_fields(items):
    """Keep the news payload shape stable and unknown source times explicit."""
    return [
        {
            **item,
            "published_at": item.get("published_at"),
            "retrieved_at": item.get("retrieved_at"),
        }
        for item in items
    ]


def diversify_news(items, limit=12, per_source=2):
    """Deduplicate real articles and fairly interleave publishers."""
    seen_urls = set()
    seen_headlines = set()
    groups = {}
    source_order = []
    for item in items:
        url = (item.get("url") or "").strip().lower()
        headline = " ".join((item.get("headline") or "").lower().split())
        if not url or not headline or url in seen_urls or headline in seen_headlines:
            continue
        seen_urls.add(url)
        seen_headlines.add(headline)
        source = (item.get("source") or "Unknown").strip() or "Unknown"
        key = source.casefold()
        if key not in groups:
            groups[key] = []
            source_order.append(key)
        groups[key].append(item)

    selected = []
    for index in range(per_source):
        for source in source_order:
            rows = groups[source]
            if index < len(rows):
                selected.append(rows[index])
                if len(selected) >= limit:
                    return selected
    return selected


def get_news_with_status(sym=None):
    """Return news, provider source, and whether the cache supplied stale data."""
    key = f"news:{sym or 'MARKET'}"
    try:
        val, stale = cache.cached(key, NEWS_CACHE_TTL_SECONDS, lambda: fetch_news(sym))
        # Finnhub's free tier returns very little per-symbol company-news (often
        # zero). Rather than leave the panel empty, fall back to general market
        # news so there's always relevant content to show.
        if sym and not val:
            market, market_stale = cache.cached(
                "news:MARKET", NEWS_CACHE_TTL_SECONDS, lambda: fetch_news(None)
            )
            return _with_timestamp_fields(diversify_news(market)), "finnhub", market_stale
        return _with_timestamp_fields(diversify_news(val)), "finnhub", stale
    except Exception as exc:
        # Provider errors may include a request URL containing an API key.
        logger.warning("news fallback to mock for %s (%s)", sym, type(exc).__name__)
        return _with_timestamp_fields(mock_news(sym)), "mock", False


def get_news(sym=None):
    """Return the display rows and source for callers that lack a stale indicator."""
    items, source, stale = get_news_with_status(sym)
    return ([] if stale else items), source


def _eligible_ticker_items(items, symbol, source, stale):
    if stale or source != "finnhub" or symbol == "MKT":
        return []
    return [
        item for item in items
        if (item.get("symbol") or "").strip().upper() == symbol
    ]


def get_ticker_news(symbol):
    """Return eligible company headlines for ticker-level signals."""
    symbol = symbol.strip().upper()
    items, source, stale = get_news_with_status(symbol)
    return _eligible_ticker_items(items, symbol, source, stale)


def watchlist_sentiment(syms: list) -> dict:
    """Aggregate only real, symbol-attributed headlines across up to 10 symbols.

    Company-news requests can fall back to general market headlines, and provider
    failures can fall back to seeded mock rows. Neither is evidence about a
    particular ticker, so keep them in coverage metadata without scoring them.
    """
    syms = list(dict.fromkeys(sym.strip().upper() for sym in syms if sym.strip()))[:10]
    bullish = 0
    bearish = 0
    neutral = 0
    coverage = []
    any_stale = False

    for sym in syms:
        try:
            items, source, stale = get_news_with_status(sym)
            any_stale = any_stale or stale
            source = (source or "unknown").strip().lower()
            ticker_items = _eligible_ticker_items(items, sym, source, stale)
            market_fallback_articles = sum(
                1 for item in items
                if (item.get("symbol") or "").strip().upper() == "MKT"
            )
            stale_articles = len(items) if stale else 0
            if stale:
                status = "stale"
            elif source != "finnhub":
                status = "unavailable"
            elif ticker_items:
                status = "available"
            else:
                status = "no_results"

            coverage.append({
                "symbol": sym,
                "status": status,
                "source": source,
                "ticker_articles": len(ticker_items),
                "market_fallback_articles": market_fallback_articles,
                "stale_articles": stale_articles,
            })

            for item in ticker_items:
                s = item.get("sentiment", "")
                if s == "Bullish":
                    bullish += 1
                elif s == "Bearish":
                    bearish += 1
                elif s == "Neutral":
                    neutral += 1
        except Exception as exc:
            logger.warning("watchlist_sentiment failed for %s (%s)", sym, type(exc).__name__)
            coverage.append({
                "symbol": sym,
                "status": "unavailable",
                "source": "error",
                "ticker_articles": 0,
                "market_fallback_articles": 0,
                "stale_articles": 0,
            })

    total = bullish + bearish + neutral

    if total == 0:
        mood = "Neutral"
    elif bullish > bearish and bullish >= neutral:
        mood = "Bullish"
    elif bearish > bullish and bearish >= neutral:
        mood = "Bearish"
    else:
        mood = "Neutral"

    return {
        "bullish": bullish,
        "bearish": bearish,
        "neutral": neutral,
        "total": total,
        "mood": mood,
        "coverage": coverage,
        "stale": any_stale,
    }
