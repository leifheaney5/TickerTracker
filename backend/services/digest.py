# backend/services/digest.py
import datetime as dt
import logging
import math
import os
import secrets
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select, update

import db
import models
import services.billing as billing
from services.quotes import get_quotes
from providers.coingecko import fetch_alert_quotes
from providers.email import _send

logger = logging.getLogger(__name__)

APP_BASE_URL = os.environ.get("APP_BASE_URL", "https://tickertracker.info")
_EASTERN = ZoneInfo("America/New_York")


def get_or_create_unsub_token(user_id: int) -> str:
    """Return the stable per-user unsubscribe token, creating one if absent."""
    with db.get_session() as s:
        st = s.get(models.Settings, user_id)
        if st is None:
            raise ValueError(f"No Settings row for user_id={user_id}")
        if st.unsub_token:
            return st.unsub_token
        token = secrets.token_urlsafe(12)
        st.unsub_token = token
        s.commit()
        return token


def unsubscribe(token: str, cadence: str = "weekly") -> bool:
    """Opt out of the cadence named in the link. Legacy links mean weekly."""
    if cadence not in ("daily", "weekly"):
        return False
    with db.get_session() as s:
        st = (s.query(models.Settings)
              .filter(models.Settings.unsub_token == token).first())
        if st is None:
            return False
        if cadence == "daily":
            st.daily_digest = False
        else:
            st.news_digest = False
        s.commit()
        return True


def build_digest_html(name: str, rows: list[dict], unsub_url: str = "", *,
                      cadence: str = "weekly", quotes_unavailable: bool = False) -> str:
    from html import escape
    from providers import email_templates as t

    safe_name = escape(name or "there")
    subject = f"Your {cadence} watchlist digest"
    greeting = (
        f'<p style="margin:0 0 16px">Hi {safe_name}, here are the latest watchlist '
        'prices, equity session moves, and crypto 24-hour moves.</p>'
    )

    if rows:
        cells = []
        for r in rows:
            change = r["change_pct"]
            color = "#8b93a0"
            movement = "—"
            if change is not None:
                color = t.UP if change >= 0 else t.DOWN
                arrow = "&#9650;" if change >= 0 else "&#9660;"
                basis = escape(r.get("basis", ""))
                movement = f"{arrow} {change:+.2f}% {basis}"
            sym = escape(str(r["symbol"]))
            cells.append(
                '<tr>'
                f'<td style="padding:11px 0;border-top:1px solid #f0f2f4;font-weight:700;'
                f'color:#11151b">{sym}</td>'
                f'<td align="right" style="padding:11px 0;border-top:1px solid #f0f2f4;'
                f'font-weight:600">${r["price"]:,.2f}</td>'
                f'<td align="right" style="padding:11px 0;border-top:1px solid #f0f2f4;'
                f'color:{color};font-weight:700">{movement}</td>'
                '</tr>'
            )
        table = (
            '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" '
            'style="font-size:14px;color:#33383f">'
            '<tr><td style="padding:0 0 4px;font-size:11px;color:#8b93a0;'
            'text-transform:uppercase;letter-spacing:.04em">Ticker</td>'
            '<td align="right" style="padding:0 0 4px;font-size:11px;color:#8b93a0;'
            'text-transform:uppercase;letter-spacing:.04em">Price</td>'
            '<td align="right" style="padding:0 0 4px;font-size:11px;color:#8b93a0;'
            'text-transform:uppercase;letter-spacing:.04em">Latest move</td></tr>'
            + "".join(cells) + '</table>'
        )
    elif quotes_unavailable:
        table = '<p style="color:#8b93a0">Watchlist prices are temporarily unavailable.</p>'
    else:
        table = '<p style="color:#8b93a0">Your watchlist is empty — add some tickers to get started.</p>'

    cta = t.button("Open Ticker Tracker", t.APP_URL)
    unsub = (
        f'<p style="margin:18px 0 0;font-size:11.5px;color:#8b93a0">'
        f'<a href="{escape(unsub_url, quote=True)}" style="color:#8b93a0">'
        f'Unsubscribe from the {cadence} digest</a></p>'
        if unsub_url else ""
    )
    return t.shell(subject, greeting + table + cta + unsub,
                   preheader="The latest prices and moves for your watchlist.")


def _digest_rows(items, quote_fn, crypto_quote_fn):
    watch = {(item.kind or "stock", item.symbol): item for item in items}
    stocks = [symbol for kind, symbol in watch if kind == "stock"]
    coins = [coin for kind, coin in watch if kind == "crypto"]
    stock_quotes, source = quote_fn(stocks) if stocks else ({}, "none")
    if source == "mock":
        stock_quotes = {}
    crypto_quotes = {}
    for start in range(0, len(coins), 100):
        try:
            crypto_quotes.update(crypto_quote_fn(coins[start:start + 100]))
        except Exception as exc:
            logger.warning("Crypto digest prices unavailable (%s)", type(exc).__name__)

    rows = []
    for (kind, symbol), item in watch.items():
        quotes = crypto_quotes if kind == "crypto" else stock_quotes
        quote = quotes.get(symbol, {})
        price = quote.get("price")
        if not isinstance(price, (int, float)) or not math.isfinite(price) or price <= 0:
            continue
        change = quote.get("change_pct")
        if not isinstance(change, (int, float)) or not math.isfinite(change):
            change = None
        rows.append({"symbol": item.coin_name or symbol if kind == "crypto" else symbol,
                     "price": price, "change_pct": change,
                     "basis": "24h" if kind == "crypto" else "session"})
    return rows


def _send_digest(cadence, quote_fn, send_fn, crypto_quote_fn, delivery_date=None) -> int:
    quote_fn = quote_fn or (lambda symbols: get_quotes(symbols, allow_mock=False))
    send_fn = send_fn or _send
    crypto_quote_fn = crypto_quote_fn or fetch_alert_quotes
    settings = models.Settings
    opted_in = settings.daily_digest if cadence == "daily" else settings.news_digest
    eligible = [opted_in.is_(True)]
    if delivery_date is not None:
        eligible.append(or_(settings.last_daily_digest_on.is_(None),
                            settings.last_daily_digest_on < delivery_date))

    with db.get_session() as s:
        users = s.scalars(select(settings.user_id).where(*eligible)).all()
    emailed = 0
    for uid in users:
        with db.get_session() as s:
            user = s.execute(select(models.User.name, models.User.email).where(
                models.User.id == uid, models.User.email_verified.is_(True))).one_or_none()
            if not user or not user.email or billing.plan_for(uid, session=s) != billing.PLAN_PRO:
                continue
            items = (s.query(models.WatchlistItem)
                     .filter_by(user_id=uid)
                     .order_by(models.WatchlistItem.position, models.WatchlistItem.id).all())
            rows = _digest_rows(items, quote_fn, crypto_quote_fn)

            # Recheck consent after provider requests. A conditional update
            # serializes daily delivery across overlapping job attempts.
            fields = {"unsub_token": func.coalesce(settings.unsub_token, secrets.token_urlsafe(12))}
            if delivery_date is not None:
                fields["last_daily_digest_on"] = delivery_date
            unsub_token = s.scalar(update(settings).where(settings.user_id == uid, *eligible)
                                   .values(**fields).returning(settings.unsub_token))
            if unsub_token is None:
                continue
            suffix = "/daily" if cadence == "daily" else ""
            unsub_url = f"{APP_BASE_URL}/api/unsubscribe/{unsub_token}{suffix}"
            html = build_digest_html(user.name, rows, unsub_url=unsub_url, cadence=cadence,
                                     quotes_unavailable=bool(items) and not rows)
            if send_fn(user.email, f"Your Ticker Tracker {cadence} digest", html):
                s.commit()
                emailed += 1
    return emailed


def send_weekly_digest(quote_fn=None, send_fn=None, *, crypto_quote_fn=None) -> int:
    return _send_digest("weekly", quote_fn, send_fn, crypto_quote_fn)


def send_daily_digest(quote_fn=None, send_fn=None, *, crypto_quote_fn=None, now=None) -> int:
    local_time = (now or dt.datetime.now(dt.timezone.utc)).astimezone(_EASTERN)
    # Railway schedules both UTC offsets. Only the one corresponding to 5 p.m.
    # Eastern can deliver, including after the daylight-saving time switch.
    if local_time.hour != 17:
        return 0
    return _send_digest("daily", quote_fn, send_fn, crypto_quote_fn, local_time.date())


def _seed_for_test(email, news_digest, symbol):
    with db.get_session() as s:
        u = models.User(email=email, name="t", email_verified=True)
        s.add(u); s.flush()
        s.add(models.Settings(user_id=u.id, news_digest=news_digest))
        wl = models.Watchlist(user_id=u.id, name="My Watchlist", position=0)
        s.add(wl); s.flush()
        s.add(models.WatchlistItem(user_id=u.id, watchlist_id=wl.id,
                                   symbol=symbol, position=0))
        # Pro subscription so the digest's is_pro() gate passes for this user.
        s.add(models.BillingSubscription(user_id=u.id, status="active", plan="pro"))
        s.commit()
