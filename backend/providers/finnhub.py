import os
import datetime as dt
import math
import requests

_BASE = "https://finnhub.io/api/v1"


def _key():
    k = os.environ.get("FINNHUB_API_KEY")
    if not k:
        raise RuntimeError("FINNHUB_API_KEY not set")
    return k


def fetch_logo(sym: str) -> str:
    """Company brand logo URL from Finnhub's /stock/profile2. Returns "" when
    the profile has no logo (e.g. unknown ticker, ETF, most non-US names)."""
    key = _key()
    r = requests.get(f"{_BASE}/stock/profile2",
                     params={"symbol": sym, "token": key}, timeout=8)
    r.raise_for_status()
    return (r.json().get("logo") or "").strip()


def _quote_data(sym: str, *, timeout: float = 8) -> dict:
    key = _key()
    r = requests.get(f"{_BASE}/quote", params={"symbol": sym, "token": key}, timeout=timeout)
    r.raise_for_status()
    return r.json()


def fetch_quote(sym: str, *, timeout: float = 8) -> dict:
    """One fast Finnhub /quote call. Returns the standard quote shape, or raises."""
    j = _quote_data(sym, timeout=timeout)
    price = j.get("c")
    # Finnhub returns c=0 for unknown/invalid symbols.
    if not price:
        raise RuntimeError(f"no Finnhub quote for {sym}")
    return {
        "price": round(float(price), 2),
        "change_pct": round(float(j.get("dp") or 0), 2),
        "day_open": round(float(j.get("o") or price), 2),
        "day_high": round(float(j.get("h") or price), 2),
        "day_low": round(float(j.get("l") or price), 2),
        "prev_close": round(float(j.get("pc") or price), 2),
        "volume": 0,  # Finnhub /quote doesn't include volume; filled by fundamentals elsewhere
    }


def fetch_alert_quote(sym: str) -> dict:
    """Keep the native price precision and provider time for actionable alerts."""
    quote = _quote_data(sym)
    return {"price": quote.get("c"), "timestamp": quote.get("t"),
            "previous_close": quote.get("pc")}


def fetch_fundamentals(sym: str, *, timeout: float = 10) -> dict:
    """Real fundamentals from the Finnhub FREE tier (profile2 + metric). Used as a
    fallback when Yahoo is rate-limited (429), so we never serve fabricated mock
    fundamentals. Returns the same shape as providers.yahoo.fetch_fundamentals.
    Raises if no key or the symbol is unknown (empty payloads)."""
    key = _key()
    p = requests.get(f"{_BASE}/stock/profile2",
                     params={"symbol": sym, "token": key}, timeout=timeout)
    p.raise_for_status()
    prof = p.json() or {}
    m = requests.get(f"{_BASE}/stock/metric",
                     params={"symbol": sym, "metric": "all", "token": key}, timeout=timeout)
    m.raise_for_status()
    met = (m.json() or {}).get("metric", {}) or {}

    industry = prof.get("finnhubIndustry") or "—"
    mc = prof.get("marketCapitalization")  # millions USD
    if not prof.get("name") and not met:
        raise RuntimeError(f"no Finnhub fundamentals for {sym}")

    def _f(x):
        try:
            return round(float(x), 2)
        except (TypeError, ValueError):
            return 0.0

    from providers.yahoo import domain_from_url  # local import avoids import cycle
    pe = met.get("peTTM")
    return {
        "pe": round(float(pe), 1) if pe else None,
        "market_cap": int(float(mc) * 1_000_000) if mc else 0,
        "sector": industry,      # Finnhub free tier exposes industry, not GICS sector
        "industry": industry,
        "week52_high": _f(met.get("52WeekHigh")),
        "week52_low": _f(met.get("52WeekLow")),
        "all_time_high": _f(met.get("52WeekHigh")),
        "all_time_low": _f(met.get("52WeekLow")),
        "beta": _f(met.get("beta")),
        "dividend_yield": _f(met.get("dividendYieldIndicatedAnnual")
                             or met.get("currentDividendYieldTTM")),
        "eps": _f(met.get("epsTTM")),
        "website": domain_from_url(prof.get("weburl")),  # for the brand-logo resolver
    }


def search_symbols(query: str) -> list:
    """Symbol search across the market (not a fixed universe). Returns a list of
    {symbol, description, type}. Raises without a key."""
    key = _key()
    r = requests.get(f"{_BASE}/search", params={"q": query, "token": key}, timeout=8)
    r.raise_for_status()
    rows = r.json().get("result", []) or []
    out = []
    for x in rows:
        sym = x.get("symbol", "")
        if not sym:
            continue
        out.append({
            "symbol": sym,
            "description": x.get("description", ""),
            "type": x.get("type", ""),
        })
    return out[:20]


def _unix_datetime(ts):
    if type(ts) not in (int, float):
        return None
    try:
        if not math.isfinite(ts) or ts <= 0:
            return None
        return dt.datetime.fromtimestamp(ts, dt.timezone.utc)
    except (OverflowError, OSError, TypeError, ValueError):
        return None


def _utc_iso(ts):
    value = _unix_datetime(ts)
    return value.isoformat(timespec="seconds").replace("+00:00", "Z") if value else None


def _ago(ts):
    published = _unix_datetime(ts)
    if published is None:
        return "recently"
    delta = dt.datetime.now(dt.timezone.utc) - published
    minutes = max(0, int(delta.total_seconds() // 60))
    hours = minutes // 60
    return f"{hours}h ago" if hours >= 1 else f"{minutes}m ago"


def _sentiment(article):
    # Finnhub free news has no sentiment; derive a light heuristic from headline.
    head = (article.get("headline") or "").lower()
    bull = any(w in head for w in ("beat", "surge", "soar", "raise", "record", "jump", "rally"))
    bear = any(w in head for w in ("miss", "fall", "drop", "cut", "probe", "lawsuit", "slump"))
    return "Bullish" if bull and not bear else "Bearish" if bear and not bull else "Neutral"


def fetch_news(sym=None) -> list:
    key = _key()
    if sym:
        today = dt.date.today()
        frm = (today - dt.timedelta(days=7)).isoformat()
        r = requests.get(f"{_BASE}/company-news",
                         params={"symbol": sym, "from": frm, "to": today.isoformat(), "token": key},
                         timeout=10)
    else:
        r = requests.get(f"{_BASE}/news", params={"category": "general", "token": key}, timeout=10)
    r.raise_for_status()
    # Pull a wider candidate pool so the service can select a genuinely mixed
    # publisher set instead of whatever source dominates the first page.
    rows = r.json()[:60]
    retrieved_at = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    out = []
    for a in rows:
        url = a.get("url", "") or ""
        if not url or "finnhub.io/api" in url:
            continue  # skip raw API endpoints / missing links (BUG-018)
        if not a.get("headline"):
            continue
        out.append({
            "source": a.get("source", "—"),
            "datetime": _ago(a.get("datetime", 0)),
            "published_at": _utc_iso(a.get("datetime")),
            "retrieved_at": retrieved_at,
            "sentiment": _sentiment(a),
            "headline": a.get("headline", ""),
            "url": url,
            "symbol": sym or "MKT",
        })
    return out


def fetch_earnings(frm: str, to: str) -> list:
    """Fetch the Finnhub earnings calendar for the given date window.

    Returns a list of dicts with keys: symbol, date, hour, epsEstimate.
    Rows without a symbol are skipped.
    """
    key = _key()
    r = requests.get(f"{_BASE}/calendar/earnings",
                     params={"from": frm, "to": to, "token": key}, timeout=10)
    r.raise_for_status()
    rows = r.json().get("earningsCalendar", []) or []
    out = []
    for x in rows:
        sym = x.get("symbol", "")
        if not sym:
            continue
        out.append({
            "symbol": sym,
            "date": x.get("date", ""),
            "hour": x.get("hour", ""),
            "epsEstimate": x.get("epsEstimate"),
        })
    return out


def fetch_ratings(sym: str) -> dict:
    key = _key()
    rec = requests.get(f"{_BASE}/stock/recommendation",
                       params={"symbol": sym, "token": key}, timeout=10)
    rec.raise_for_status()
    recs = rec.json()
    if not recs:
        raise RuntimeError(f"no recommendations for {sym}")
    latest = recs[0]
    dist = {"strongBuy": latest.get("strongBuy", 0), "buy": latest.get("buy", 0),
            "hold": latest.get("hold", 0), "sell": latest.get("sell", 0),
            "strongSell": latest.get("strongSell", 0)}
    pt = requests.get(f"{_BASE}/stock/price-target",
                      params={"symbol": sym, "token": key}, timeout=10)
    target = {"low": 0, "high": 0, "mean": 0, "current": 0}
    if pt.ok:
        j = pt.json()
        target = {"low": j.get("targetLow", 0), "high": j.get("targetHigh", 0),
                  "mean": j.get("targetMean", 0), "current": j.get("lastPrice", 0)}
    score = (dist["strongBuy"] + dist["buy"] * 2 + dist["hold"] * 3
             + dist["sell"] * 4 + dist["strongSell"] * 5) / max(1, sum(dist.values()))
    consensus = ("Strong Buy" if score < 1.6 else "Buy" if score < 2.5
                 else "Hold" if score < 3.5 else "Sell" if score < 4.5 else "Strong Sell")
    return {"consensus": consensus, "distribution": dist, "target": target}
