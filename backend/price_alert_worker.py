"""Evaluate fresh provider observations outside the browser and web workers."""

import datetime as dt
import logging
import math
import os
import signal
import time
from concurrent.futures import Future, ThreadPoolExecutor
from threading import Event, Lock, Thread
from typing import Callable
from zoneinfo import ZoneInfo

from providers import coingecko, finnhub, yahoo
from providers.finnhub_ws import FinnhubWSClient
from services.price_alerts import active_symbols, drain_deliveries, evaluate_quote, is_fresh_quote
from services.stream import backoff_delay

logger = logging.getLogger(__name__)
_ET = ZoneInfo("America/New_York")
_STREAM_SYMBOLS = 50
_STOCKS_PER_POLL = 12
_COINS_PER_POLL = 100
_POLL_SECONDS = 60


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _number(value) -> float | None:
    if type(value) not in (int, float):
        return None
    try:
        return float(value) if math.isfinite(value) else None
    except OverflowError:
        return None


def _timestamp(value) -> dt.datetime | None:
    try:
        if isinstance(value, str):
            stamp = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
            return stamp.astimezone(dt.timezone.utc) if stamp.tzinfo else None
        number = _number(value)
        if number is not None and number > 0:
            return dt.datetime.fromtimestamp(number, dt.timezone.utc)
    except (ValueError, OverflowError, OSError):
        pass
    return None


def _snapshot(kind: str, quote: dict, now: dt.datetime):
    price = _number(quote.get("price"))
    stamp = _timestamp(quote.get("timestamp"))
    if price is not None and price > 0 and is_fresh_quote(kind, stamp, now=now):
        return price, stamp
    return None


def _stock_quote(symbol: str, now: dt.datetime | None):
    for fetch in (finnhub.fetch_alert_quote, yahoo.fetch_alert_quote):
        try:
            quote = fetch(symbol)
            snapshot = _snapshot("stock", quote, now or _now())
            if snapshot:
                return (*snapshot, _number(quote.get("previous_close")))
        except Exception as exc:
            logger.debug("Price alert quote unavailable for %s (%s)", symbol, type(exc).__name__)
    return None


def _poll_window(symbols, limit: int, now: dt.datetime, interval: int) -> list[str]:
    ordered = sorted(symbols)
    windows = (len(ordered) + limit - 1) // limit
    if not windows:
        return []
    index = int(now.timestamp()) // interval % windows * limit
    return ordered[index:index + limit]


def reconcile_prices(*, symbols: dict[str, set[str]] | None = None, now: dt.datetime | None = None,
                     interval: int = 300, on_stock: Callable[[str, dt.date, float], None] | None = None) -> int:
    """Poll bounded rotating batches using real provider timestamps only.

    The default rotation matches the five-minute scheduled fallback. The worker
    rotates every minute and passes same-date previous closes to the live feed.
    """
    reference = now or _now()
    local = reference.astimezone(_ET)
    symbols = active_symbols() if symbols is None else symbols
    stocks = _poll_window(symbols["stock"], _STOCKS_PER_POLL, reference, interval)
    coins = _poll_window(symbols["crypto"], _COINS_PER_POLL, reference, interval)
    fired = 0
    if stocks and local.weekday() < 5 and dt.time(4) <= local.time() < dt.time(20, 3):
        with ThreadPoolExecutor(max_workers=6) as pool:
            quotes = pool.map(lambda symbol: _stock_quote(symbol, now), stocks)
            for symbol, quote in zip(stocks, quotes):
                if quote is None:
                    continue
                price, stamp, previous_close = quote
                session_date = stamp.astimezone(_ET).date()
                if session_date == local.date() and previous_close and previous_close > 0 and on_stock:
                    on_stock(symbol, session_date, previous_close)
                fired += evaluate_quote("stock", symbol, price, stamp,
                                        previous_close=previous_close, session_date=session_date)

    if coins:
        try:
            quotes = coingecko.fetch_alert_quotes(coins)
        except Exception as exc:
            logger.warning("Crypto alert quotes unavailable (%s)", type(exc).__name__)
            quotes = {}
        for symbol in coins:
            quote = quotes.get(symbol, {})
            snapshot = _snapshot("crypto", quote, now or _now())
            if snapshot:
                fired += evaluate_quote("crypto", symbol, *snapshot,
                                        change_pct=_number(quote.get("change_pct")))
    return fired


class _TradeBuffer:
    """Keep both extremes per symbol, preserving brief threshold hits during bursts."""

    def __init__(self):
        self._lock = Lock()
        self._pending: dict[str, tuple[tuple[float, dt.datetime], tuple[float, dt.datetime]]] = {}

    def record(self, symbol: str, price: float, milliseconds: int) -> None:
        epoch_ms = _number(milliseconds)
        stamp = _timestamp(epoch_ms / 1000) if epoch_ms is not None else None
        if not is_fresh_quote("stock", stamp, now=_now()) or not math.isfinite(price) or price <= 0:
            return
        trade = (price, stamp)
        with self._lock:
            low, high = self._pending.get(symbol, (trade, trade))
            self._pending[symbol] = min(low, trade), max(high, trade)

    def take(self):
        with self._lock:
            pending, self._pending = self._pending, {}
        return pending


class _TradeStream:
    """Keep a single upstream socket and update subscriptions in place."""

    def __init__(self):
        self.buffer = _TradeBuffer()
        self._symbols: tuple[str, ...] = ()
        self._client = None
        self._thread = None
        self._started = 0.0
        self._attempts = 0

    def update(self, symbols) -> None:
        subscribed = tuple(sorted(symbols)[:_STREAM_SYMBOLS])
        if self._thread and self._thread.is_alive():
            if subscribed != self._symbols:
                self._symbols = subscribed
                if subscribed:
                    self._client.update_symbols(list(subscribed))
                else:
                    self.close()
            return
        if not subscribed:
            self._symbols = ()
            return
        now = time.monotonic()
        uptime = now - self._started
        if subscribed != self._symbols or uptime >= 60:
            self._attempts = 0
        elif uptime < backoff_delay(self._attempts, cap=30):
            return
        self._symbols = subscribed
        def on_trade(symbol, price, timestamp):
            if symbol in self._symbols:
                self.buffer.record(symbol, price, timestamp)

        self._client = FinnhubWSClient(list(subscribed), on_trade)
        self._thread = Thread(target=self._client.connect, name="price-alert-trades", daemon=True)
        self._started = now
        self._attempts = min(self._attempts + 1, 5)
        self._thread.start()

    def close(self) -> None:
        if self._client:
            self._client.close()


def _ready(future: Future | None) -> bool:
    if future is None:
        return True
    if not future.done():
        return False
    try:
        future.result()
    except Exception as exc:
        logger.error("Price alert background task failed (%s)", type(exc).__name__)
    return True


def _deliver(stop: Event, channel: str) -> None:
    while not stop.is_set():
        try:
            drain_deliveries(limit=5, channel=channel)
        except Exception as exc:
            logger.error("Could not dispatch %s price alerts (%s)", channel, type(exc).__name__)
        stop.wait(1)


def run_worker(stop: Event) -> None:
    symbols = {"stock": set(), "crypto": set()}
    baselines: dict[str, tuple[dt.date, float]] = {}
    baseline_lock = Lock()
    next_refresh = next_poll = 0.0
    ready = False
    poll = None
    stream = _TradeStream()

    def remember_close(symbol, session_date, previous_close):
        with baseline_lock:
            baselines[symbol] = (session_date, previous_close)

    for channel in ("email", "discord", "push"):
        Thread(target=_deliver, args=(stop, channel), name=f"price-alert-{channel}", daemon=True).start()

    with ThreadPoolExecutor(max_workers=1) as pool:
        try:
            while not stop.is_set():
                now = time.monotonic()
                if now >= next_refresh:
                    try:
                        symbols = active_symbols()
                        if not ready:
                            logger.info("Price alert worker ready. Connected to the alert database.")
                            ready = True
                        with baseline_lock:
                            for symbol in baselines.keys() - symbols["stock"]:
                                del baselines[symbol]
                    except Exception as exc:
                        logger.error("Could not refresh alert symbols (%s)", type(exc).__name__)
                    next_refresh = now + 5
                stream.update(symbols["stock"])
                for symbol, trades in stream.buffer.take().items():
                    if symbol not in symbols["stock"]:
                        continue
                    with baseline_lock:
                        close_date, previous_close = baselines.get(symbol, (None, None))
                    for price, stamp in sorted(set(trades), key=lambda trade: trade[1]):
                        session_date = stamp.astimezone(_ET).date()
                        try:
                            evaluate_quote("stock", symbol, price, stamp, session_date=session_date,
                                           previous_close=previous_close if close_date == session_date else None)
                        except Exception as exc:
                            logger.error("Could not evaluate trade for %s (%s)", symbol, type(exc).__name__)
                if now >= next_poll and _ready(poll):
                    poll = pool.submit(reconcile_prices, symbols=symbols,
                                       interval=_POLL_SECONDS, on_stock=remember_close)
                    next_poll = now + _POLL_SECONDS
                stop.wait(0.25)
        finally:
            stop.set()
            stream.close()


def main() -> None:
    from db import engine, init_db

    logging.basicConfig(level=logging.INFO)
    if os.environ.get("RAILWAY_ENVIRONMENT_ID") and engine.dialect.name != "postgresql":
        raise RuntimeError("The Railway price alert worker requires the shared PostgreSQL database.")
    init_db()
    stop = Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    run_worker(stop)


if __name__ == "__main__":
    main()
