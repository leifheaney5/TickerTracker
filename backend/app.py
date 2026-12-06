import json as _json
import math
import os
import re
import datetime as _dt
from flask import Flask, Response, jsonify, request, send_from_directory, stream_with_context, make_response

# Serve the built frontend (Vite emits to ../frontend/dist). In production a
# single Flask service hosts both the SPA and the /api endpoints. We disable
# Flask's auto static route so it can't shadow the SPA catch-all below.
_FRONTEND_DIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend", "dist")

app = Flask(__name__, static_folder=None)

from flask_login import current_user
from auth import init_login
init_login(app)


def _require_user():
    """Return the authenticated user's id (int), or None if anonymous."""
    if not getattr(current_user, "is_authenticated", False):
        return None
    return int(current_user.id)

from auth.routes import auth_bp
app.register_blueprint(auth_bp, url_prefix="/api/auth")

from auth.twofactor import twofactor_bp
app.register_blueprint(twofactor_bp, url_prefix="/api/2fa")

from auth.webauthn_auth import webauthn_bp
app.register_blueprint(webauthn_bp, url_prefix="/api/webauthn")


@app.after_request
def _security_headers(resp):
    # Baseline security headers (clickjacking, MIME-sniffing, referrer leakage,
    # transport). Kept conservative so the SPA + CDN logos/fonts still work.
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault(
        "Content-Security-Policy",
        # SPA uses inline styles (design tokens) + external font/logo CDNs + the
        # same-origin API. frame-ancestors 'none' backstops clickjacking.
        "default-src 'self'; "
        "img-src 'self' https: data:; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; "
        "script-src 'self'; "
        "connect-src 'self'; "
        "frame-src https://finviz.com/widgets/map; "
        "frame-ancestors 'none'; "
        "base-uri 'self'",
    )
    if os.environ.get("APP_BASE_URL", "").startswith("https"):
        resp.headers.setdefault("Strict-Transport-Security",
                                "max-age=31536000; includeSubDomains")
    return resp

from auth.google import register as register_google
register_google(app)

from auth.apple import register as register_apple
register_apple(app)

# ─── Lightweight IP-keyed rate limit for the public market proxy ─────────────
# The unauthenticated /api market endpoints proxy upstream providers (Finnhub/
# Yahoo). A caller rotating symbols can force cache-miss fetches and burn our
# provider quota. This caps requests per client IP over a sliding window. In-
# process (single gunicorn service); for multi-instance, swap for Redis.
import time as _time
from collections import deque, defaultdict
import threading as _threading

_RL_WINDOW = 60          # seconds
_RL_MAX = 120            # max market-proxy requests per IP per window
_rl_hits: dict = defaultdict(deque)
_rl_lock = _threading.Lock()

# Only throttle the public provider-proxy routes (read-only market data).
_RL_PREFIXES = ("/api/quotes", "/api/history", "/api/fundamentals",
                "/api/news", "/api/ratings", "/api/crypto", "/api/fng",
                "/api/search", "/api/earnings", "/api/sentiment", "/api/pulse",
                "/api/logos", "/api/stream/quotes", "/api/market/")


def _client_ip():
    # Railway/Proxies set X-Forwarded-For; take the first hop. Falls back to
    # remote_addr. (Used only for rate-limit bucketing, not for auth.)
    xff = request.headers.get("X-Forwarded-For", "")
    return xff.split(",")[0].strip() if xff else (request.remote_addr or "?")


@app.before_request
def _rate_limit_market():
    path = request.path
    if not any(path.startswith(p) for p in _RL_PREFIXES):
        return None
    ip = _client_ip()
    now = _time.monotonic()
    with _rl_lock:
        dq = _rl_hits[ip]
        cutoff = now - _RL_WINDOW
        while dq and dq[0] < cutoff:
            dq.popleft()
        if len(dq) >= _RL_MAX:
            retry = max(1, int(_RL_WINDOW - (now - dq[0])))
            resp = jsonify({"data": {"error": "rate limit exceeded"},
                            "meta": {"source": "ratelimit", "stale": False}})
            resp.status_code = 429
            resp.headers["Retry-After"] = str(retry)
            return resp
        dq.append(now)
    return None

# Input validation: bound attacker-controlled values so they cannot be used to
# inflate the cache or hammer providers. Symbols are short alnum (+ . / -),
# timeframes come from a fixed whitelist, and the per-request symbol count is capped.
_SYMBOL_RE = re.compile(r"^[A-Z0-9.\-]{1,12}$")
_VALID_TF = {"1D", "5D", "1W", "1M", "3M", "1Y", "5Y", "YTD", "MAX"}
_MAX_SYMS = 60
_MAX_DISPLAY_SYMS = 6


def valid_symbol(sym: str) -> bool:
    return bool(_SYMBOL_RE.match(sym or ""))


_COIN_ID_RE = re.compile(r"^[a-z0-9-]{1,64}$")


def valid_coin_id(s: str) -> bool:
    return bool(_COIN_ID_RE.match(s or ""))


def _target_write_fields(body, include_defaults=False):
    """Validate API target values and map the public sell names to storage."""
    values = {}
    for key in ("buy_target", "target", "sell_target"):
        if key not in body:
            continue
        raw = body[key]
        if isinstance(raw, bool):
            raise ValueError("invalid target")
        try:
            value = float(raw)
        except (TypeError, ValueError):
            raise ValueError("invalid target") from None
        if not math.isfinite(value) or value < 0:
            raise ValueError("invalid target")
        values[key] = value

    fields = {}
    if include_defaults or "buy_target" in values:
        fields["buy_target"] = values.get("buy_target", 0.0)
    if "sell_target" in values:
        fields["target"] = values["sell_target"]
    elif "target" in values:
        fields["target"] = values["target"]
    elif include_defaults:
        fields["target"] = 0.0
    return fields


def envelope(data, source="internal", stale=False, fetched_at=None):
    return jsonify({"data": data, "meta": {
        "source": source,
        "stale": stale,
        "fetched_at": fetched_at or _dt.datetime.now(_dt.timezone.utc).isoformat(),
    }})


@app.route("/api/health")
def health():
    return envelope({"status": "ok"})


from display_cache import snapshot_time
from services.quotes import HOME_BENCHMARKS, HOME_SAMPLE, get_display_quotes, get_quotes, get_market_status
from services.history import display_history, get_history
from services.fundamentals import display_fundamentals, get_fundamentals
from services.crypto import get_crypto, get_fng, get_crypto_search
from services import market_overview


@app.route("/api/quotes")
def quotes_route():
    if request.args.get("display") == "1":
        try:
            syms = _display_symbols(_MAX_SYMS)
        except ValueError as exc:
            return envelope({"error": str(exc)}), 400
        return _display_quotes_response(syms, primary=len(syms) == 1)
    syms = [s.strip().upper() for s in request.args.get("syms", "").split(",") if s.strip()]
    syms = [s for s in syms if valid_symbol(s)][:_MAX_SYMS]
    quotes, source = get_quotes(syms)
    return envelope({"quotes": quotes, "market_status": get_market_status()}, source=source)


def _display_symbols(limit=_MAX_DISPLAY_SYMS):
    raw = request.args.get("syms", "")
    if len(raw) > limit * 13:
        raise ValueError("too many symbols")
    syms = list(dict.fromkeys(sym.strip().upper() for sym in raw.split(",") if sym.strip()))
    if not syms or len(syms) > limit or not all(map(valid_symbol, syms)):
        raise ValueError("invalid symbols")
    return syms


def _display_quotes_response(syms, *, primary=False):
    quotes, source, stale, fetched_at = get_display_quotes(syms, primary=primary)
    return envelope(
        {"quotes": quotes, "market_status": get_market_status()},
        source=source, stale=stale, fetched_at=snapshot_time(fetched_at) if fetched_at is not None else None,
    )


@app.route("/api/market/home-quotes")
def home_quotes_route():
    syms = HOME_BENCHMARKS if request.args.get("sample") == "0" else HOME_BENCHMARKS + HOME_SAMPLE
    return _display_quotes_response(syms)


def _market_exchange():
    exchange = request.args.get("exchange", "").strip().upper() or None
    if exchange is not None and exchange not in market_overview.EXCHANGES:
        raise ValueError("invalid exchange")
    return exchange


def _market_text_filter(name, max_length):
    value = request.args.get(name, "").strip()
    if len(value) > max_length:
        raise ValueError(f"invalid {name}")
    return value or None


def _market_envelope(snapshot, data, exchange):
    return envelope(
        data,
        source="fmp" if snapshot["configured"] else "unavailable",
        stale=market_overview.is_stale(snapshot, exchange),
    )


@app.route("/api/market/overview")
def market_overview_route():
    try:
        exchange = _market_exchange()
    except ValueError as exc:
        return envelope({"error": str(exc)}), 400
    snapshot = market_overview.get_snapshot()
    return _market_envelope(snapshot, market_overview.summarize(snapshot, exchange), exchange)


@app.route("/api/market/map")
def market_map_route():
    try:
        exchange = _market_exchange()
        sector = _market_text_filter("sector", 100)
    except ValueError as exc:
        return envelope({"error": str(exc)}), 400
    snapshot = market_overview.get_snapshot()
    return _market_envelope(snapshot, market_overview.market_map(snapshot, exchange, sector), exchange)


@app.route("/api/market/stocks")
def market_stocks_route():
    try:
        exchange = _market_exchange()
        sector = _market_text_filter("sector", 100)
        search = _market_text_filter("search", 100)
        page = int(request.args.get("page", "1"))
        limit = int(request.args.get("limit", "50"))
        if not (1 <= page <= 10000 and 1 <= limit <= 100):
            raise ValueError("invalid pagination")
    except ValueError:
        return envelope({"error": "invalid stock filters or pagination"}), 400
    snapshot = market_overview.get_snapshot()
    data = market_overview.market_stocks(snapshot, exchange, sector, search, page, limit)
    return _market_envelope(snapshot, data, exchange)


@app.route("/api/history/<sym>")
def history_route(sym):
    sym = sym.upper()
    tf = request.args.get("tf", "3M")
    if not valid_symbol(sym) or tf not in _VALID_TF:
        return envelope({"error": "invalid symbol or timeframe"}), 400
    if request.args.get("display") == "1":
        result = display_history([sym], tf, wait_for=1.4, primary=True).get(sym)
        if result is None:
            return envelope([], source="unavailable")
        return envelope(
            result.value, source="yahoo-cache" if result.stale else "yahoo", stale=result.stale,
            fetched_at=snapshot_time(result.fetched_at),
        )
    bars, source, stale = get_history(sym, tf)
    return envelope(bars, source=source, stale=stale)


def _display_batch_envelope(data, snapshots, source):
    if not snapshots:
        return envelope(data, source="unavailable")
    fetched_at = max(snapshot.fetched_at for snapshot in snapshots.values())
    return envelope(
        data, source=source, stale=any(snapshot.stale for snapshot in snapshots.values()),
        fetched_at=snapshot_time(fetched_at),
    )


@app.route("/api/history")
def history_batch_route():
    tf = request.args.get("tf", "1M")
    try:
        syms = _display_symbols()
        if tf not in _VALID_TF:
            raise ValueError("invalid timeframe")
    except ValueError as exc:
        return envelope({"error": str(exc)}), 400
    snapshots = display_history(syms, tf, wait_for=0.7)
    return _display_batch_envelope({sym: snapshot.value for sym, snapshot in snapshots.items()}, snapshots, "yahoo")


@app.route("/api/fundamentals/<sym>")
def fundamentals_route(sym):
    sym = sym.upper()
    if not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    data, source, stale = get_fundamentals(sym)
    return envelope(data, source=source, stale=stale)


@app.route("/api/fundamentals")
def fundamentals_batch_route():
    try:
        syms = _display_symbols()
    except ValueError as exc:
        return envelope({"error": str(exc)}), 400
    snapshots = display_fundamentals(syms, wait_for=0.7)
    data = {sym: snapshot.value[0] for sym, snapshot in snapshots.items()}
    sources = {snapshot.value[1] for snapshot in snapshots.values()}
    source = next(iter(sources)) if len(sources) == 1 else "mixed"
    return _display_batch_envelope(data, snapshots, source)


@app.route("/api/logos")
def logos_route():
    from services.logos import get_logos
    syms = [s.strip().upper() for s in request.args.get("syms", "").split(",") if s.strip()]
    syms = [s for s in syms if valid_symbol(s)][:_MAX_SYMS]
    return envelope(get_logos(syms), source="finnhub")


@app.route("/api/search")
def search_route():
    q = (request.args.get("q") or "").strip()
    if len(q) < 1 or len(q) > 40:
        return envelope([], source="finnhub")
    from services.search import search
    results, source = search(q)
    return envelope(results, source=source)


_CRYPTO_LIMITS = {25, 50, 100}


@app.route("/api/crypto")
def crypto_route():
    try:
        limit = int(request.args.get("limit", 50))
    except (TypeError, ValueError):
        limit = 50
    if limit not in _CRYPTO_LIMITS:
        limit = 50
    raw = request.args.get("watch", "")
    watch = [i.strip() for i in raw.split(",") if i.strip()]
    watch = [i for i in watch if valid_coin_id(i)][:50]
    data, source = get_crypto(limit=limit, extra_ids=watch)
    return envelope(data, source=source)


@app.route("/api/crypto/search")
def crypto_search_route():
    q = (request.args.get("q", "") or "").strip()
    if len(q) < 2:
        return envelope([], source="internal")
    data, source = get_crypto_search(q)
    return envelope(data, source=source)


@app.route("/api/fng")
def fng_route():
    data, source = get_fng()
    return envelope(data, source=source)


from services.news import get_news_with_status, watchlist_sentiment
from services.ratings import get_ratings
from services.earnings import get_earnings


@app.route("/api/news")
def news_route():
    sym = request.args.get("sym")
    if sym:
        sym = sym.upper()
        if not valid_symbol(sym):
            return envelope({"error": "invalid symbol"}), 400
    data, source, stale = get_news_with_status(sym)  # sym None → market news
    return envelope(data, source=source, stale=stale)


@app.route("/api/sentiment")
def sentiment_route():
    raw = request.args.get("syms", "")
    syms = [s.strip().upper() for s in raw.split(",") if s.strip()]
    syms = [s for s in syms if valid_symbol(s)]
    result = watchlist_sentiment(syms)
    return envelope(result, source="composite", stale=result["stale"])


@app.route("/api/earnings")
def earnings_route():
    raw = request.args.get("syms", "")
    syms = [s.strip().upper() for s in raw.split(",") if s.strip()]
    syms = [s for s in syms if valid_symbol(s)][:_MAX_SYMS]
    data, source = get_earnings(syms)
    return envelope(data, source=source)


@app.route("/api/ratings/<sym>")
def ratings_route(sym):
    sym = sym.upper()
    if not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    data, source = get_ratings(sym)
    return envelope(data, source=source)


from services import pulse as pulse_svc


@app.route("/api/pulse/<sym>")
def pulse_route(sym):
    sym = sym.upper()
    if not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    data = pulse_svc.compute_pulse(sym)
    return envelope(data, source="composite")


from services import signal_history as signal_history_svc


@app.route("/api/pulse/<sym>/history")
def pulse_history_route(sym):
    sym = sym.upper()
    if not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    data = signal_history_svc.get_signal_history(sym, days=90)
    return envelope(data, source="signal_history")


from services import signal_alerts as signal_alerts_svc


@app.route("/api/pulse/<sym>/signals")
def pulse_signals_route(sym):
    sym = sym.upper()
    if not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    data = signal_alerts_svc.evaluate_signal_alerts(sym)
    return envelope(data, source="signal_alerts")


# ─── Finnhub WS stream ingestion (opt-in via FINNHUB_STREAM_ENABLED) ─────────
# Importing services.stream is always safe — no side effects at import time.
# maybe_start() is a no-op when the env var is absent.
from services import stream as _stream
_stream.manager.maybe_start()


# ─── Stream delivery: status + SSE quote feed ─────────────────────────────────
# The SSE route is a gunicorn sync-worker "slow client": each connection holds
# a worker for SSE_MAX_TICKS × SSE_TICK_INTERVAL seconds (defaults: 30 × 2s =
# 60s).  Keep SSE_MAX_TICKS small and let clients reconnect.  This must remain
# behind FINNHUB_STREAM_ENABLED so the default production path (60s REST poll)
# is unchanged.

@app.route("/api/stream/status")
def stream_status():
    """Return whether the SSE stream endpoint is enabled on this deployment."""
    enabled = bool(os.environ.get("FINNHUB_STREAM_ENABLED"))
    return jsonify({"enabled": enabled})


@app.route("/api/stream/quotes")
def stream_quotes_route():
    """SSE endpoint: emit current cached quotes for the requested symbols.

    Guarded by FINNHUB_STREAM_ENABLED; returns 404 JSON when disabled so the
    frontend falls back cleanly to the existing 60s REST poll.

    Query params:
        symbols  – comma-separated symbol list (same validation as /api/quotes)

    Events:
        data: {quotes: {...}, source: "finnhub_ws"|"finnhub"|...}
        After SSE_MAX_TICKS events, sends ``event: close`` so the client
        reconnects; this bounds worker occupancy.
    """
    if not os.environ.get("FINNHUB_STREAM_ENABLED"):
        return jsonify({"error": "streaming disabled"}), 404

    raw = request.args.get("symbols", "")
    syms = [s.strip().upper() for s in raw.split(",") if s.strip()]
    syms = [s for s in syms if valid_symbol(s)][:_MAX_SYMS]
    if not syms:
        return jsonify({"error": "no valid symbols"}), 400

    # Update the WS subscription so the ingestion thread tracks these symbols.
    _stream.manager.update_symbols(syms)

    max_ticks = int(os.environ.get("SSE_MAX_TICKS", "30"))
    tick_interval = float(os.environ.get("SSE_TICK_INTERVAL", "2.0"))

    def generate():
        from services.quotes import get_quotes
        for _ in range(max_ticks):
            quotes, source = get_quotes(syms)
            payload = _json.dumps({"quotes": quotes, "source": source})
            yield f"data: {payload}\n\n"
            _time.sleep(tick_interval)
        yield "event: close\ndata: reconnect\n\n"

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # disable nginx/Railway buffering
        },
    )


# ─── Persistence (Postgres/SQLite via DATABASE_URL) ──────────────────────────
import db as _db
_db.init_db()

from services.store import (get_watchlist, add_watch, update_watch, remove_watch,
                            get_settings, update_settings,
                            get_holdings, set_holding, remove_holding)
from services.share import create_share, resolve_share
from services.screens import list_screens, save_screen, delete_screen
from services import digest as _digest
from services import watchlists as _wls
from services import billing as _billing
from services import price_alerts as _price_alerts


@app.route("/api/watchlist", methods=["GET"])
def watchlist_get():
    if _require_user() is None:
        return envelope({"error": "authentication required"}), 401
    return envelope(get_watchlist(), source="db")


@app.route("/api/watchlist", methods=["POST"])
def watchlist_post():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    kind = b.get("kind", "stock")
    if kind == "crypto":
        sym = (b.get("symbol") or "").strip().lower()
        if not valid_coin_id(sym):
            return envelope({"error": "invalid coin id"}), 400
    else:
        sym = (b.get("symbol") or "").upper()
        if not valid_symbol(sym):
            return envelope({"error": "invalid symbol"}), 400
    try:
        target_fields = _target_write_fields(b, include_defaults=True)
    except ValueError:
        return envelope({"error": "invalid target"}), 400
    # Free-plan watchlist limit applies to both stocks and crypto coins.
    err = _billing.check_watchlist_add(uid, sym)
    if err:
        return jsonify(err), 402
    try:
        item = add_watch(sym, **target_fields,
                         alert_price=float(b.get("alert_price", 0) or 0),
                         alert_dir=b.get("alert_dir", "above"),
                         kind=kind, coin_name=(b.get("coin_name") or "")[:64])
    except _wls.FreeLimit:
        return envelope({"error": "free_limit"}), 402
    return envelope(item, source="db")


@app.route("/api/watchlist/<sym>", methods=["PATCH"])
def watchlist_patch(sym):
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    # Explicit allowlist of client-patchable fields (avoid mass-assignment).
    allowed = {"alert_price", "alert_dir", "alert_active"}
    fields = {k: v for k, v in b.items() if k in allowed}
    try:
        fields.update(_target_write_fields(b))
    except ValueError:
        return envelope({"error": "invalid target"}), 400
    if fields.get("alert_active") is True:
        err = _billing.check_alert_activate(uid, sym.upper())
        if err:
            return jsonify(err), 402
    item = update_watch(sym, **fields)
    if item is None:
        return envelope({"error": "not found"}, source="db"), 404
    return envelope(item, source="db")


@app.route("/api/watchlist/<sym>", methods=["DELETE"])
def watchlist_delete(sym):
    if _require_user() is None:
        return envelope({"error": "authentication required"}), 401
    return envelope({"removed": remove_watch(sym)}, source="db")


# ─── Multi-watchlist routes ───────────────────────────────────────────────────

@app.route("/api/watchlists", methods=["GET"])
def watchlists_get():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    return envelope(_wls.list_watchlists(uid), source="db")


@app.route("/api/watchlists", methods=["POST"])
def watchlists_post():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    name = (b.get("name") or "").strip() or "Untitled"
    try:
        return envelope(_wls.create_watchlist(uid, name), source="db")
    except _wls.PremiumRequired:
        return envelope({"error": "premium_required"}), 402


@app.route("/api/watchlists/<int:list_id>", methods=["PATCH"])
def watchlists_patch(list_id):
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    res = _wls.rename_or_move_list(uid, list_id, name=b.get("name"), position=b.get("position"))
    if res is None:
        return envelope({"error": "not found"}), 404
    return envelope(res, source="db")


@app.route("/api/watchlists/<int:list_id>", methods=["DELETE"])
def watchlists_delete(list_id):
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    try:
        return envelope({"deleted": _wls.delete_watchlist(uid, list_id)}, source="db")
    except _wls.LastList:
        return envelope({"error": "last_list"}), 409


@app.route("/api/watchlists/<int:list_id>/items", methods=["POST"])
def watchlist_item_post(list_id):
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    sym = (b.get("symbol") or "").upper()
    if not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    try:
        target_fields = _target_write_fields(b, include_defaults=True)
    except ValueError:
        return envelope({"error": "invalid target"}), 400
    try:
        item = _wls.add_item(uid, list_id, sym,
                             **target_fields,
                             alert_price=float(b.get("alert_price", 0) or 0),
                             alert_dir=b.get("alert_dir", "above"))
        return envelope(item, source="db")
    except _wls.FreeLimit:
        return envelope({"error": "free_limit"}), 402
    except ValueError:
        return envelope({"error": "not found"}), 404


@app.route("/api/watchlists/<int:list_id>/items/<sym>", methods=["PATCH"])
def watchlist_item_patch(list_id, sym):
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    allowed = {"alert_price", "alert_dir", "alert_active", "position", "watchlist_id"}
    fields = {k: v for k, v in b.items() if k in allowed}
    try:
        fields.update(_target_write_fields(b))
    except ValueError:
        return envelope({"error": "invalid target"}), 400
    try:
        item = _wls.update_item(uid, list_id, sym.upper(), **fields)
    except ValueError:
        return envelope({"error": "not found"}), 404
    if item is None:
        return envelope({"error": "not found"}), 404
    return envelope(item, source="db")


@app.route("/api/watchlists/<int:list_id>/items/<sym>", methods=["DELETE"])
def watchlist_item_delete(list_id, sym):
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    return envelope({"removed": _wls.remove_item(uid, list_id, sym.upper())}, source="db")


@app.route("/api/watchlists/<int:list_id>/share", methods=["POST"])
def watchlist_list_share(list_id):
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    return envelope({"token": create_share(uid, list_id)}, source="db")


@app.route("/api/settings", methods=["GET"])
def settings_get():
    if _require_user() is None:
        return envelope({"error": "authentication required"}), 401
    return envelope(get_settings(), source="db")


@app.route("/api/price-alerts/settings", methods=["GET", "PATCH"])
def price_alert_settings():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    if request.method == "GET":
        return envelope(_price_alerts.get_settings(uid), source="db")
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return envelope({"error": "Expected a JSON object."}), 400
    try:
        return envelope(_price_alerts.update_settings(uid, payload), source="db")
    except _price_alerts.RuleError as error:
        return envelope({"error": str(error)}), error.status


@app.route("/api/price-alerts/targets", methods=["GET", "PUT"])
def price_alert_targets():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    if request.method == "GET":
        return envelope(_price_alerts.list_targets(uid), source="db")
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return envelope({"error": "Expected a JSON object."}), 400
    try:
        return envelope(_price_alerts.save_target(uid, payload), source="db")
    except _price_alerts.RuleError as error:
        return envelope({"error": str(error)}), error.status


@app.route("/api/settings", methods=["PATCH"])
def settings_patch():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    # Explicit allowlist of client-patchable settings (avoid mass-assignment).
    # broker_connected/broker_name are intentionally included while the brokerage
    # link is a self-scoped DEMO toggle; when a real broker OAuth flow exists,
    # move those two to server-only control.
    allowed = {"live_updates", "alert_notifs", "news_digest", "daily_digest", "hide_balances",
               "currency", "broker_connected", "broker_name"}
    fields = {k: v for k, v in b.items() if k in allowed}
    digest_flags = {name: fields[name] for name in ("news_digest", "daily_digest") if name in fields}
    if any(type(enabled) is not bool for enabled in digest_flags.values()):
        return envelope({"error": "Digest preferences must be true or false."}), 400
    if any(digest_flags.values()):
        err = _billing.check_digest_enable(uid)
        if err:
            return jsonify(err), 402
    return envelope(update_settings(**fields), source="db")


@app.route("/api/holdings", methods=["GET"])
def holdings_get():
    if _require_user() is None:
        return envelope({"error": "authentication required"}), 401
    return envelope(get_holdings(), source="db")


@app.route("/api/holdings", methods=["POST"])
def holdings_post():
    if _require_user() is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    sym = (b.get("symbol") or "").upper()
    if not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    return envelope(set_holding(sym, float(b.get("shares", 0) or 0),
                                float(b.get("avg_cost", 0) or 0)), source="db")


@app.route("/api/holdings/<sym>", methods=["DELETE"])
def holdings_delete(sym):
    if _require_user() is None:
        return envelope({"error": "authentication required"}), 401
    return envelope({"removed": remove_holding(sym)}, source="db")


# ─── Transaction ledger + Portfolio P&L engine ───────────────────────────────
# These routes are the richer path for recording positions (average-cost method,
# realized P&L, fee tracking). The legacy POST /api/holdings setter remains for
# quick manual overrides; transactions are the authoritative source.

from services.portfolio import record_transaction, list_transactions, compute_pnl as _compute_pnl


@app.route("/api/transactions", methods=["GET"])
def transactions_get():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    sym = request.args.get("symbol", "").upper() or None
    if sym and not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    return envelope(list_transactions(uid, symbol=sym), source="db")


@app.route("/api/transactions", methods=["POST"])
def transactions_post():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    sym = (b.get("symbol") or "").upper()
    if not valid_symbol(sym):
        return envelope({"error": "invalid symbol"}), 400
    kind = (b.get("kind") or "").lower()
    if kind not in ("buy", "sell"):
        return envelope({"error": "kind must be 'buy' or 'sell'"}), 400
    try:
        qty = float(b.get("quantity") or b.get("qty") or 0)
        price = float(b.get("price") or 0)
        fees = float(b.get("fees") or 0)
    except (TypeError, ValueError):
        return envelope({"error": "quantity, price, fees must be numeric"}), 400
    if qty <= 0 or price <= 0:
        return envelope({"error": "quantity and price must be positive"}), 400
    # Parse optional executed_at (ISO 8601)
    executed_at = None
    if b.get("executed_at"):
        try:
            executed_at = _dt.datetime.fromisoformat(str(b["executed_at"]).replace("Z", "+00:00"))
        except ValueError:
            return envelope({"error": "executed_at must be ISO 8601"}), 400
    note = str(b.get("note") or "")[:500] or None  # sanitize + cap length
    try:
        result = record_transaction(uid, sym, kind, qty, price, fees, executed_at, note)
    except ValueError as e:
        return envelope({"error": str(e)}), 400
    return envelope(result, source="db"), 201


@app.route("/api/portfolio/pnl", methods=["GET"])
def portfolio_pnl_get():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    # quote_fn: pull from the cached quote layer (respects 60s TTL).
    # Import here to avoid circular-import concerns with the module-level imports.
    from services.quotes import get_quotes as _gq

    def _quote_fn(sym):
        quotes, _ = _gq([sym])
        return quotes.get(sym, {})

    result = _compute_pnl(uid, _quote_fn)
    return envelope(result, source="finnhub")


@app.route("/api/portfolio/dividends", methods=["GET"])
def portfolio_dividends_get():
    """GET /api/portfolio/dividends — dividend rows + annual income estimate.

    Auth required. Returns:
        {rows: [{symbol, ex_date, pay_date, per_share, shares, total, status}],
         annual_income_estimate: <float>}

    ``status`` is "upcoming" when ex_date >= today, else "paid".
    Rows are sorted ascending by ex_date. Returns empty rows when the user
    has no holdings or no dividend data is available.
    """
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    from services.dividends import upcoming_dividends
    result = upcoming_dividends(uid)
    return envelope(result, source="yahoo")


_BENCHMARK_VALID_TF = {"1M", "3M", "1Y", "5Y"}
_BENCHMARK_VALID_INDEX = {"SPY", "QQQ"}


@app.route("/api/portfolio/benchmark", methods=["GET"])
def portfolio_benchmark_get():
    """GET /api/portfolio/benchmark?tf=1Y&index=SPY — normalized %-growth overlay.

    Auth required. Query params (all optional, defaults shown):
        tf    – timeframe: 1M | 3M | 1Y | 5Y  (default: 1Y)
        index – benchmark ETF: SPY | QQQ       (default: SPY)

    Returns:
        {dates: [...], portfolio_pct: [...], benchmark_pct: [...],
         index: "SPY", disclaimer: "..."}

    HONESTY: this is a current-holdings backtest (today's positions applied
    retroactively). The disclaimer field and UI label make this explicit.
    """
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401

    tf = request.args.get("tf", "1Y").upper()
    index = request.args.get("index", "SPY").upper()

    if tf not in _BENCHMARK_VALID_TF:
        return envelope({"error": f"tf must be one of {sorted(_BENCHMARK_VALID_TF)}"}), 400
    if index not in _BENCHMARK_VALID_INDEX:
        return envelope({"error": f"index must be one of {sorted(_BENCHMARK_VALID_INDEX)}"}), 400

    from services.benchmark import portfolio_vs_benchmark
    result = portfolio_vs_benchmark(uid, tf, index)
    return envelope(result, source="yahoo")


# ─── Saved screener filters ──────────────────────────────────────────────────

@app.route("/api/screens", methods=["GET"])
def screens_get():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    return envelope(list_screens(uid), source="db")


@app.route("/api/screens", methods=["POST"])
def screens_post():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    # Explicit allowlist — only name + filters accepted.
    name = b.get("name") or ""
    filters = b.get("filters") or {}
    if not name:
        return envelope({"error": "name is required"}), 400
    if not isinstance(filters, dict):
        return envelope({"error": "filters must be an object"}), 400
    err = _billing.check_screen_add(uid)
    if err:
        return jsonify(err), 402
    return envelope(save_screen(uid, name, filters), source="db")


@app.route("/api/screens/<int:screen_id>", methods=["DELETE"])
def screens_delete(screen_id):
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    return envelope({"deleted": delete_screen(uid, screen_id)}, source="db")


# ─── One-click unsubscribe (unauthenticated; token is unguessable) ───────────

@app.route("/api/unsubscribe/<token>", defaults={"cadence": "weekly"})
@app.route("/api/unsubscribe/<token>/<any(daily):cadence>")
def unsubscribe_route(token, cadence):
    ok = _digest.unsubscribe(token, cadence)
    if ok:
        body = (
            "<!doctype html><html><head><meta charset=utf-8>"
            "<title>Unsubscribed</title></head><body style='font-family:sans-serif;padding:2rem'>"
            "<h2>You've been unsubscribed from Ticker Tracker emails.</h2>"
            f"<p>Your {cadence} digest is turned off. "
            "You can re-enable them any time in your account settings.</p>"
            "</body></html>"
        )
    else:
        body = (
            "<!doctype html><html><head><meta charset=utf-8>"
            "<title>Invalid link</title></head><body style='font-family:sans-serif;padding:2rem'>"
            "<h2>This unsubscribe link is invalid.</h2>"
            "<p>The link may have expired or already been used. "
            "Contact support if you need help.</p>"
            "</body></html>"
        )
    from flask import make_response
    resp = make_response(body, 200)
    resp.content_type = "text/html; charset=utf-8"
    return resp


# ─── Shareable watchlist links ────────────────────────────────────────────────

@app.route("/api/watchlist/share", methods=["POST"])
def watchlist_share_create():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    token = create_share(uid)
    return envelope({"token": token}, source="db")


@app.route("/api/shared/<token>")
def shared_watchlist(token):
    result = resolve_share(token)
    if result is None:
        return envelope({"error": "not found"}), 404
    return envelope(result, source="db")


# ─── Billing (Stripe subscriptions) ──────────────────────────────────────────

@app.route("/api/billing", methods=["GET"])
def billing_get():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    return envelope(_billing.get_billing_state(uid), source="db")


@app.route("/api/billing/checkout", methods=["POST"])
def billing_checkout():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    b = request.get_json(force=True) or {}
    interval = "annual" if b.get("interval") == "annual" else "monthly"
    try:
        url = _billing.create_checkout_session(uid, interval)
    except _billing.BillingNotConfigured as e:
        return envelope({"error": "billing unavailable", "detail": str(e)}), 503
    return envelope({"url": url}, source="stripe")


@app.route("/api/billing/portal", methods=["POST"])
def billing_portal():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    try:
        url = _billing.create_portal_session(uid)
    except _billing.BillingNotConfigured as e:
        return envelope({"error": "billing unavailable", "detail": str(e)}), 503
    return envelope({"url": url}, source="stripe")


@app.route("/api/stripe/webhook", methods=["POST"])
def stripe_webhook():
    import stripe
    payload = request.get_data()
    sig = request.headers.get("Stripe-Signature", "")
    secret = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
    try:
        event = stripe.Webhook.construct_event(payload, sig, secret)
    except Exception:
        return jsonify({"error": "invalid signature"}), 400
    _billing.handle_webhook_event(event)
    return jsonify({"received": True}), 200


# ─── Web Push ────────────────────────────────────────────────────────────────
# VAPID public key exposure + subscription upsert / removal.
# Price alerts dispatch through the backend worker and scheduled fallback.

@app.route("/api/push/vapid-public-key", methods=["GET"])
def push_vapid_key():
    from providers.webpush import vapid_public_key

    return jsonify({"key": vapid_public_key()})


@app.route("/api/push/subscription-status", methods=["POST"])
def push_subscription_status():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    from models import PushSubscription
    from providers.webpush import valid_push_endpoint

    body = request.get_json(silent=True)
    endpoint = body.get("endpoint") if isinstance(body, dict) else None
    if not valid_push_endpoint(endpoint):
        return envelope({"subscribed": False}, source="db")
    with _db.get_session() as session:
        enrolled = session.query(PushSubscription.id).filter_by(user_id=uid, endpoint=endpoint).first()
    return envelope({"subscribed": enrolled is not None}, source="db")


@app.route("/api/push/subscribe", methods=["POST"])
def push_subscribe():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    from sqlalchemy import and_, or_
    from sqlalchemy.dialects.postgresql import insert as pg_insert
    from sqlalchemy.dialects.sqlite import insert as sqlite_insert
    from models import PushSubscription
    from providers.webpush import valid_push_endpoint, valid_push_keys

    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get("keys"), dict):
        return envelope({"error": "Invalid browser subscription."}), 400
    endpoint = body.get("endpoint")
    p256dh, auth_key = (body["keys"].get(key) for key in ("p256dh", "auth"))
    if not valid_push_endpoint(endpoint) or not valid_push_keys(p256dh, auth_key):
        return envelope({"error": "Invalid browser subscription."}), 400
    with _db.get_session() as session:
        insert = pg_insert if session.bind.dialect.name == "postgresql" else sqlite_insert
        values = {"user_id": uid, "p256dh": p256dh, "auth": auth_key}
        # A shared browser can switch accounts. Require possession of the
        # current endpoint's keys before transferring an existing subscription.
        upsert = insert(PushSubscription).values(endpoint=endpoint, **values).on_conflict_do_update(
            index_elements=[PushSubscription.endpoint], set_=values,
            where=or_(PushSubscription.user_id == uid,
                      and_(PushSubscription.p256dh == p256dh, PushSubscription.auth == auth_key)),
        )
        if not session.execute(upsert).rowcount:
            return envelope({"error": "Browser subscription could not be claimed."}), 409
        session.commit()
    return envelope({"subscribed": True}, source="db")


@app.route("/api/push/unsubscribe", methods=["POST"])
def push_unsubscribe():
    uid = _require_user()
    if uid is None:
        return envelope({"error": "authentication required"}), 401
    body = request.get_json(silent=True)
    endpoint = body.get("endpoint") if isinstance(body, dict) else None
    if not isinstance(endpoint, str) or not endpoint.strip() or len(endpoint) > 4096:
        return envelope({"error": "endpoint is required"}), 400
    from models import PushSubscription

    with _db.get_session() as session:
        session.query(PushSubscription).filter_by(
            user_id=uid, endpoint=endpoint.strip(),
        ).delete()
        session.commit()
    return envelope({"unsubscribed": True}, source="db")
# ─── Per-page SEO meta injection ─────────────────────────────────────────────
# Flask reads the built index.html and rewrites <title>, <meta>, OG/Twitter tags,
# canonical, and JSON-LD for specific public routes before serving. This gives
# crawlers and social-unfurl bots correct per-page meta without a Node SSR server.
# The React SPA still boots normally in the browser on top of the returned HTML.

_BASE_URL = "https://tickertracker.info"

_MARKET_OVERVIEW_META = (
    "Stock Market Overview, Heatmap & Movers | Ticker Tracker",
    "See benchmark ETFs, market breadth, a stock heatmap, movers, sector snapshots,"
    " and market headlines. Open a ticker for its chart and alerts.",
    f"{_BASE_URL}/dashboard",
)

# path → (title, meta description, canonical URL)
# "path" here is the value Flask passes to the catch-all (no leading slash).
_PAGE_META: dict = {
    "": _MARKET_OVERVIEW_META,
    "dashboard": _MARKET_OVERVIEW_META,
    "market": _MARKET_OVERVIEW_META,
    "crypto": (
        "Crypto Dashboard — Fear & Greed Index, Market Map & Watchlist | Ticker Tracker",
        "Monitor crypto prices, track the live Fear & Greed Index, and manage a unified"
        " crypto and stock watchlist. Live data from CoinGecko and alternative.me.",
        f"{_BASE_URL}/crypto",
    ),
}


def _get_index_html_str() -> str:
    """Read the built index.html. Returns empty string if not built yet."""
    index = os.path.join(_FRONTEND_DIST, "index.html")
    try:
        with open(index, "r", encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ""


def _esc_attr(s: str) -> str:
    """Minimal HTML attribute-value escaping."""
    return s.replace("&", "&amp;").replace('"', "&quot;")


def _inject_meta(
    html: str,
    title: str,
    description: str,
    canonical: str,
    og_title: str | None = None,
    og_description: str | None = None,
    extra_head: str = "",
) -> str:
    """Return a copy of index.html with per-page meta tags injected."""
    ot = og_title or title
    od = og_description or description

    html = re.sub(r"<title>[^<]*</title>",
                  f"<title>{_esc_attr(title)}</title>", html)
    html = re.sub(r'<meta name="description" content="[^"]*"',
                  f'<meta name="description" content="{_esc_attr(description)}"', html)
    html = re.sub(r'<meta property="og:title" content="[^"]*"',
                  f'<meta property="og:title" content="{_esc_attr(ot)}"', html)
    html = re.sub(r'<meta property="og:description" content="[^"]*"',
                  f'<meta property="og:description" content="{_esc_attr(od)}"', html)
    html = re.sub(r'<meta property="og:url" content="[^"]*"',
                  f'<meta property="og:url" content="{_esc_attr(canonical)}"', html)
    html = re.sub(r'<meta name="twitter:title" content="[^"]*"',
                  f'<meta name="twitter:title" content="{_esc_attr(ot)}"', html)
    html = re.sub(r'<meta name="twitter:description" content="[^"]*"',
                  f'<meta name="twitter:description" content="{_esc_attr(od)}"', html)

    canonical_tag = f'<link rel="canonical" href="{_esc_attr(canonical)}" />'
    inject = f"  {canonical_tag}"
    if extra_head:
        inject += f"\n  {extra_head}"
    html = html.replace("</head>", f"{inject}\n  </head>", 1)
    return html


def _html_response(html: str):
    from providers import fmp_market

    provider = "native" if fmp_market.configured() else "finviz"
    html = html.replace("</head>", f'<meta name="market-map-provider" content="{provider}">\n</head>', 1)
    resp = make_response(html, 200)
    resp.content_type = "text/html; charset=utf-8"
    resp.cache_control.no_cache = True
    return resp


def _serve_fng_page():
    """Serve /crypto/fear-and-greed with live F&G data injected into meta + JSON-LD."""
    raw = _get_index_html_str()
    if not raw:
        return jsonify({"error": "frontend not built",
                        "hint": "run: cd frontend && npm run build"}), 503

    fng_data, _ = get_fng()
    value: int = fng_data.get("value", 50) if isinstance(fng_data, dict) else 50
    label: str = fng_data.get("label", "Neutral") if isinstance(fng_data, dict) else "Neutral"
    today = _dt.date.today().isoformat()

    title = f"Crypto Fear & Greed Index Today — {value} ({label}) | Ticker Tracker"
    description = (
        f"Today's Crypto Fear & Greed Index: {value}/100 ({label}). "
        "Updated daily by alternative.me. "
        "Includes BTC dominance and major crypto-coin market context."
    )
    canonical = f"{_BASE_URL}/crypto/fear-and-greed"

    dataset_ld = _json.dumps({
        "@context": "https://schema.org",
        "@type": "Dataset",
        "name": f"Crypto Fear & Greed Index — {today}",
        "description": (
            "Daily 0–100 index measuring crypto market sentiment. "
            "Source: alternative.me Fear & Greed Index."
        ),
        "url": "https://tickertracker.info/crypto/fear-and-greed",
        "creator": {
            "@type": "Organization",
            "name": "alternative.me",
            "url": "https://alternative.me",
        },
        "temporalCoverage": "2018-02-01/..",
        "measurementTechnique": (
            "Composite of volatility, market momentum/volume, social media, "
            "surveys, Bitcoin dominance, and Google Trends."
        ),
        "variableMeasured": "Crypto market sentiment (0=Extreme Fear, 100=Extreme Greed)",
        "license": "https://alternative.me/crypto/fear-and-greed-index/",
    }, ensure_ascii=False)

    extra_head = f'<script type="application/ld+json">{dataset_ld}</script>'

    html = _inject_meta(raw, title, description, canonical, extra_head=extra_head)
    return _html_response(html)


# ─── SPA fallback ────────────────────────────────────────────────────────────
# Serve the built index.html for any non-API path so client-side state-driven
# navigation works on hard refresh. Known public routes get per-page meta
# injected before the HTML is returned so crawlers and social unfurls see the
# correct title/description/OG tags. Unknown /api/* paths still 404 as JSON.
@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def spa(path):
    if path.startswith("api/"):
        return jsonify({"error": "not found"}), 404
    full = os.path.join(_FRONTEND_DIST, path)
    if path and os.path.isfile(full):
        mime_type = "image/webp" if path.lower().endswith(".webp") else None
        if re.fullmatch(r"assets/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css)", path):
            response = send_from_directory(_FRONTEND_DIST, path, max_age=31_536_000)
            response.cache_control.immutable = True
            return response
        return send_from_directory(_FRONTEND_DIST, path, mimetype=mime_type)

    # /crypto/fear-and-greed: live F&G value injected into title + Dataset JSON-LD.
    if path == "crypto/fear-and-greed":
        return _serve_fng_page()

    # Known marketing-adjacent routes: inject static per-page meta for SEO/social.
    if path in _PAGE_META:
        raw = _get_index_html_str()
        if raw:
            title, desc, canonical = _PAGE_META[path]
            return _html_response(_inject_meta(raw, title, desc, canonical))

    raw = _get_index_html_str()
    if raw:
        return _html_response(raw)
    return jsonify({"error": "frontend not built", "hint": "run: cd frontend && npm run build"}), 503


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)
