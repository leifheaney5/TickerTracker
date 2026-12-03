"""Build one market snapshot from exchange quote batches and active listings."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import math
import time
from zoneinfo import ZoneInfo

import cache
from providers import fmp_market


EXCHANGES = fmp_market.EXCHANGES
_SNAPSHOT_TTL = 120
_LISTINGS_TTL = 12 * 60 * 60
_MAX_QUOTE_CACHE_AGE = 15 * 60
_MAX_LISTINGS_CACHE_AGE = 7 * 24 * 60 * 60
_MAX_CLOCK_SKEW = 60
_MAX_MOVERS = 10
_EASTERN = ZoneInfo("America/New_York")


def _utc_iso(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat()


def _session(timestamp):
    return datetime.fromtimestamp(timestamp, _EASTERN).date().isoformat()


def _number(value):
    if type(value) in (int, float) and math.isfinite(value):
        return value
    return None


def _positive(value):
    value = _number(value)
    return value if value is not None and value > 0 else None


def _read_listings(exchange):
    def load():
        rows = fmp_market.fetch_listings(exchange)
        if not rows:
            raise fmp_market.FMPMarketError("No active listings returned")
        return {"rows": rows, "fetchedAt": time.time()}

    try:
        payload, stale = cache.cached(f"market:us:listings:{exchange}", _LISTINGS_TTL, load)
    except fmp_market.FMPMarketError:
        return [], False
    if time.time() - payload["fetchedAt"] > _MAX_LISTINGS_CACHE_AGE:
        return [], False
    return payload["rows"], stale


def _read_exchange_quotes(exchange):
    try:
        return fmp_market.fetch_quotes(exchange)
    except fmp_market.FMPMarketError:
        return []


def _read_quote_batch(executor):
    def load():
        batches = dict(zip(EXCHANGES, executor.map(_read_exchange_quotes, EXCHANGES)))
        if not any(batches.values()):
            raise fmp_market.FMPMarketError("No exchange quotes returned")
        return {"exchanges": batches, "fetchedAt": time.time()}

    try:
        payload, stale = cache.cached("market:us:quote-batch", _SNAPSHOT_TTL, load)
    except fmp_market.FMPMarketError:
        return {}, False
    if time.time() - payload["fetchedAt"] > _MAX_QUOTE_CACHE_AGE:
        return {}, True
    return payload["exchanges"], stale


def _index_quotes(rows, valid_symbols, now):
    quotes = {}
    for row in rows:
        symbol = row["symbol"]
        timestamp = _positive(row.get("timestamp"))
        if symbol not in valid_symbols or timestamp is None or timestamp > now + _MAX_CLOCK_SKEW:
            continue
        if _positive(row.get("price")) is None or _number(row.get("change_pct")) is None:
            continue
        previous = quotes.get(symbol)
        if previous is None or timestamp > previous["timestamp"]:
            quotes[symbol] = row
    return quotes


def _join_row(listing, quote):
    volume = _number(quote.get("volume")) if quote else None
    return {
        "symbol": listing["symbol"],
        "name": listing.get("name") or listing["symbol"],
        "exchange": listing["exchange"],
        "sector": listing.get("sector") or "Unclassified",
        "industry": listing.get("industry") or "",
        "price": quote["price"] if quote else None,
        "change_pct": quote["change_pct"] if quote else None,
        "volume": volume if volume is not None and volume >= 0 else None,
        "market_cap": (
            _positive(quote.get("market_cap")) if quote else None
        ) or _positive(listing.get("market_cap")),
    }


def _build_snapshot():
    # Both reference and quote data use fixed exchange keys. Filters never add
    # provider requests or cache keys, and the three public views share this pull.
    with ThreadPoolExecutor(max_workers=len(EXCHANGES) * 2) as executor:
        listings_jobs = {exchange: executor.submit(_read_listings, exchange) for exchange in EXCHANGES}
        quote_batches, quotes_stale = _read_quote_batch(executor)
        listings = {exchange: job.result() for exchange, job in listings_jobs.items()}

    now = time.time()
    unique = {}
    for exchange in EXCHANGES:
        for row in listings[exchange][0]:
            if row["exchange"] == exchange:
                unique.setdefault(row["symbol"], row)

    exchange_listings = {exchange: [] for exchange in EXCHANGES}
    for row in unique.values():
        exchange_listings[row["exchange"]].append(row)

    indexed_quotes = {
        exchange: _index_quotes(
            quote_batches.get(exchange, []),
            {r["symbol"] for r in exchange_listings[exchange]},
            now,
        )
        for exchange in EXCHANGES
    }
    newest = max(
        (quote["timestamp"] for quotes in indexed_quotes.values() for quote in quotes.values()),
        default=None,
    )
    session_date = _session(newest) if newest is not None else None

    rows = []
    coverage = []
    venues_as_of = {}
    stale_venues = []
    for exchange in EXCHANGES:
        quotes = {
            symbol: quote
            for symbol, quote in indexed_quotes[exchange].items()
            if _session(quote["timestamp"]) == session_date
        }
        venue_listings = exchange_listings[exchange]
        rows.extend(_join_row(listing, quotes.get(listing["symbol"])) for listing in venue_listings)
        as_of = max((quote["timestamp"] for quote in quotes.values()), default=None)
        venues_as_of[exchange] = _utc_iso(as_of) if as_of is not None else None
        if quotes_stale or listings[exchange][1]:
            stale_venues.append(exchange)
        coverage.append({
            "exchange": exchange,
            "listed": len(venue_listings),
            "quoted": len(quotes),
            "available": bool(quotes),
        })

    rows.sort(key=lambda row: row["symbol"])
    return {
        "configured": True,
        "rows": rows,
        "coverage": coverage,
        "sessionDate": session_date,
        "venuesAsOf": venues_as_of,
        "staleVenues": stale_venues,
    }


def get_snapshot():
    if not fmp_market.configured():
        return {
            "configured": False,
            "rows": [],
            "coverage": [
                {"exchange": exchange, "listed": 0, "quoted": 0, "available": False}
                for exchange in EXCHANGES
            ],
            "sessionDate": None,
            "venuesAsOf": {},
            "staleVenues": [],
        }
    snapshot, _ = cache.cached("market:us:snapshot", _SNAPSHOT_TTL, _build_snapshot)
    return snapshot


def is_stale(snapshot, exchange=None):
    stale_venues = snapshot["staleVenues"]
    return exchange in stale_venues if exchange else bool(stale_venues)


def _filter_rows(snapshot, exchange, sector=None, search=None):
    sector = sector.casefold() if sector else None
    search = search.casefold() if search else None
    return [
        row for row in snapshot["rows"]
        if (exchange is None or row["exchange"] == exchange)
        and (sector is None or row["sector"].casefold() == sector)
        and (search is None or search in row["symbol"].casefold() or search in row["name"].casefold())
    ]


def _summarize_sectors(rows):
    groups = {}
    for row in rows:
        group = groups.setdefault(row["sector"], {"count": 0, "changes": [], "caps": []})
        group["count"] += 1
        if row["change_pct"] is not None:
            group["changes"].append(row["change_pct"])
        if row["market_cap"] is not None:
            group["caps"].append(row["market_cap"])

    return [
        {
            "name": name,
            "count": group["count"],
            "quoted": len(group["changes"]),
            "marketCap": math.fsum(group["caps"]) if group["caps"] else None,
            "changePct": math.fsum(group["changes"]) / len(group["changes"]) if group["changes"] else None,
        }
        for name, group in sorted(groups.items())
    ]


def summarize(snapshot, exchange=None):
    rows = _filter_rows(snapshot, exchange)
    quoted = [row for row in rows if row["change_pct"] is not None]
    advancing = [row for row in quoted if row["change_pct"] > 0]
    declining = [row for row in quoted if row["change_pct"] < 0]
    active = [row for row in quoted if row["volume"] is not None]
    coverage = [venue for venue in snapshot["coverage"] if exchange is None or venue["exchange"] == exchange]
    stale = is_stale(snapshot, exchange)
    if not snapshot["configured"]:
        status = "unconfigured"
    elif not quoted:
        status = "unavailable"
    elif stale or not all(venue["available"] for venue in coverage):
        status = "partial"
    else:
        status = "ready"

    as_of = max(
        (value for venue, value in snapshot["venuesAsOf"].items() if value and (not exchange or venue == exchange)),
        default=None,
    )
    return {
        "status": status,
        "asOf": as_of,
        "sessionDate": snapshot["sessionDate"] if quoted else None,
        "stale": stale,
        "exchangeCoverage": coverage,
        "breadth": {
            "advancing": len(advancing),
            "declining": len(declining),
            "flat": len(quoted) - len(advancing) - len(declining),
            "total": len(quoted),
            "universeSize": len(rows),
        },
        "sectors": _summarize_sectors(rows),
        "gainers": sorted(advancing, key=lambda row: -row["change_pct"])[:_MAX_MOVERS],
        "losers": sorted(declining, key=lambda row: row["change_pct"])[:_MAX_MOVERS],
        "mostActive": sorted(active, key=lambda row: -row["volume"])[:_MAX_MOVERS],
        "volumeCoverage": len(active),
    }


def market_map(snapshot, exchange=None, sector=None):
    rows = _filter_rows(snapshot, exchange, sector)
    items = [
        {key: row[key] for key in ("symbol", "sector", "market_cap", "change_pct")}
        for row in rows if row["market_cap"] is not None
    ]
    items.sort(key=lambda row: -row["market_cap"])
    return {"items": items, "total": len(rows)}


def market_stocks(snapshot, exchange=None, sector=None, search=None, page=1, limit=50):
    rows = _filter_rows(snapshot, exchange, sector, search)
    start = (page - 1) * limit
    return {"items": rows[start:start + limit], "total": len(rows), "page": page, "limit": limit}
