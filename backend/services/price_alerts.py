"""User-owned price rules and the durable notification delivery queue."""

import datetime as dt
import logging
import math
import os
import re
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import aliased

import db
import models
from models import PriceAlertDelivery, PriceAlertEvent, PriceAlertPreference, PriceAlertTarget
from providers import webpush
from services import billing, premium

logger = logging.getLogger(__name__)
_STOCK = re.compile(r"[A-Z0-9.\-]{1,12}")
_CRYPTO = re.compile(r"[a-z0-9-]{1,64}")
_MAX_QUOTE_AGE = {"stock": dt.timedelta(minutes=2), "crypto": dt.timedelta(minutes=10)}
_DELIVERY_WINDOW = dt.timedelta(minutes=30)
_LEASE = dt.timedelta(minutes=2)
_MAX_ATTEMPTS = 5


class RuleError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _now():
    # Keep UTC in storage, including on SQLite, which drops timezone information.
    return dt.datetime.now(dt.UTC).replace(tzinfo=None)


def _number(value):
    return type(value) in (int, float) and abs(value) <= 1e300 and math.isfinite(value)


def _threshold(value):
    if value is not None and (not _number(value) or value <= 0):
        raise RuleError("Threshold must be a positive finite number.")
    return value


def _flags(payload, *names):
    if any(name in payload and type(payload[name]) is not bool for name in names):
        raise RuleError("Delivery options must be true or false.")


def _discord_available(uid):
    from services.price_alert_delivery import discord_configured

    owner = os.environ.get("TICKERTRACKER_DISCORD_ALERT_USER_ID", "").strip()
    return owner == str(uid) and discord_configured()


def _pro_or_billing_disabled(session, uid):
    return not billing.billing_enabled() or billing.plan_for(uid, session=session) == billing.PLAN_PRO


def _email_available(session, user):
    return bool(user.email and user.email_verified and _pro_or_billing_disabled(session, user.id))


def _push_available(session, uid):
    if not webpush.vapid_public_key():
        return False
    subscriptions = session.query(models.PushSubscription.endpoint).filter_by(user_id=uid)
    return any(webpush.valid_push_endpoint(endpoint) for (endpoint,) in subscriptions)


def _validate_channels(session, user, email, discord, push):
    if not (email or discord or push):
        raise RuleError("Choose at least one delivery channel.")
    if email and not _email_available(session, user):
        raise RuleError("Email alerts require a verified email and a plan that includes email alerts.", 403)
    if discord and not _discord_available(user.id):
        raise RuleError("Discord alerts are unavailable for this account.", 403)
    if push and not _push_available(session, user.id):
        raise RuleError("Enable browser notifications in Settings to use browser delivery.", 403)


def _kind_column():
    return func.coalesce(func.nullif(models.WatchlistItem.kind, ""), "stock")


def _following(session, uid, kind, symbol):
    item = models.WatchlistItem
    query = session.query(item.id).filter(item.user_id == uid, _kind_column() == kind,
                                          item.symbol == symbol)
    if not _pro_or_billing_disabled(session, uid):
        other = aliased(item)
        position = func.coalesce(item.position, 0)
        other_position = func.coalesce(other.position, 0)
        preceding = (select(func.count()).where(
            other.user_id == uid,
            other.watchlist_id.is_not_distinct_from(item.watchlist_id),
            or_(other_position < position, and_(other_position == position, other.id < item.id)),
        ).correlate(item).scalar_subquery())
        query = query.filter(preceding < premium.FREE_MAX_ACTIVE_ITEMS)
    return query.first() is not None


def _last_mover_trigger(session, uid, prefs):
    if prefs is None or prefs.movers_threshold is None:
        return None
    event = (session.query(PriceAlertEvent).filter_by(user_id=uid, rule_type="mover")
             .filter(PriceAlertEvent.created_at >= prefs.enabled_at)
             .order_by(PriceAlertEvent.observed_at.desc(), PriceAlertEvent.id.desc()).first())
    if event is None:
        return None
    deliveries = session.query(PriceAlertDelivery.channel, PriceAlertDelivery.status).filter_by(event_id=event.id)
    return {"kind": event.kind, "symbol": event.symbol, "price": event.price, "change_pct": event.change_pct,
            "observed_at": event.observed_at.replace(tzinfo=dt.UTC).isoformat(),
            "deliveries": {channel: status for channel, status in deliveries}}


def _settings_view(session, user, prefs):
    email_available = _email_available(session, user)
    return {
        "movers_threshold": prefs.movers_threshold if prefs else None,
        "movers_email": prefs.movers_email if prefs else False,
        "movers_discord": prefs.movers_discord if prefs else _discord_available(user.id),
        "movers_push": prefs.movers_push if prefs else False,
        "discord_available": _discord_available(user.id),
        "email_available": email_available,
        "email_delivery_ready": email_available and bool(
            os.environ.get("RESEND_API_KEY", "").strip() and os.environ.get("MAIL_FROM", "").strip()
        ),
        "push_available": _push_available(session, user.id),
        "last_mover": _last_mover_trigger(session, user.id, prefs),
    }


def get_settings(uid):
    with db.get_session() as session:
        return _settings_view(session, session.get(models.User, uid),
                              session.get(PriceAlertPreference, uid))


def update_settings(uid, payload):
    _flags(payload, "movers_email", "movers_discord", "movers_push")
    with db.get_session() as session:
        user = session.get(models.User, uid, with_for_update=True)
        prefs = session.get(PriceAlertPreference, uid, with_for_update=True)
        current = _settings_view(session, user, prefs)
        threshold = _threshold(payload.get("movers_threshold", current["movers_threshold"]))
        email = payload.get("movers_email", current["movers_email"])
        discord = payload.get("movers_discord", current["movers_discord"])
        push = payload.get("movers_push", current["movers_push"])
        if threshold is not None:
            _validate_channels(session, user, email, discord, push)
        if prefs is None:
            prefs = PriceAlertPreference(user_id=uid, enabled_at=_now())
            session.add(prefs)
        if threshold != prefs.movers_threshold:
            prefs.enabled_at = _now()
        prefs.movers_threshold = threshold
        prefs.movers_email = email
        prefs.movers_discord = discord
        prefs.movers_push = push
        session.commit()
        return _settings_view(session, user, prefs)


def _target_view(rule, last_trigger=None):
    return {"kind": rule.kind, "symbol": rule.symbol, "side": rule.side,
            "threshold": rule.threshold, "email": rule.email, "discord": rule.discord,
            "push": rule.push,
            "triggered_at": (rule.triggered_at.replace(tzinfo=dt.UTC).isoformat()
                             if rule.triggered_at else None),
            "last_trigger": last_trigger if rule.triggered_at else None}


def _target_triggers(session, uid, *, target_id=None):
    target, event, delivery = PriceAlertTarget, PriceAlertEvent, PriceAlertDelivery
    # Validate the rule's current generation in the database, then key the
    # results by generation in case a rule changes between the two reads.
    rows = (select(target.id, target.arm_id, event.price, event.observed_at,
                   delivery.channel, delivery.status)
            .select_from(target)
            .join(event, and_(event.target_id == target.id, event.user_id == target.user_id,
                              event.event_key == "target:" + target.arm_id))
            .outerjoin(delivery, delivery.event_id == event.id)
            .where(target.user_id == uid, target.triggered_at.is_not(None), target.threshold.is_not(None)))
    if target_id is not None:
        rows = rows.where(target.id == target_id)
    triggers = {}
    for rule_id, arm_id, price, observed_at, channel, status in session.execute(rows):
        key = (rule_id, arm_id)
        if key not in triggers:
            triggers[key] = {"price": price, "observed_at": observed_at.replace(tzinfo=dt.UTC).isoformat(),
                             "deliveries": {}}
        if channel is not None:
            triggers[key]["deliveries"][channel] = status
    return triggers


def list_targets(uid):
    with db.get_session() as session:
        rules = (session.query(PriceAlertTarget).filter_by(user_id=uid)
                 .filter(PriceAlertTarget.threshold.is_not(None))
                 .order_by(PriceAlertTarget.symbol, PriceAlertTarget.side))
        followed = [rule for rule in rules if _following(session, uid, rule.kind, rule.symbol)]
        triggers = _target_triggers(session, uid) if any(rule.triggered_at for rule in followed) else {}
        return [_target_view(rule, triggers.get((rule.id, rule.arm_id))) for rule in followed]


def save_target(uid, payload):
    kind, symbol, side = (payload.get(key) for key in ("kind", "symbol", "side"))
    if not isinstance(symbol, str) or kind not in ("stock", "crypto") or side not in ("buy", "sell"):
        raise RuleError("A valid ticker and buy or sell side are required.")
    symbol = symbol.strip().upper() if kind == "stock" else symbol.strip().lower()
    if not (_STOCK if kind == "stock" else _CRYPTO).fullmatch(symbol):
        raise RuleError("Invalid ticker symbol.")
    if "threshold" not in payload:
        raise RuleError("A threshold is required.")
    threshold = _threshold(payload["threshold"])
    _flags(payload, "email", "discord", "push", "rearm")
    email, discord = payload.get("email", False), payload.get("discord", False)
    with db.get_session() as session:
        user = session.get(models.User, uid, with_for_update=True)
        if not _following(session, uid, kind, symbol):
            raise RuleError("Add this ticker to your active watchlist first.", 404)
        rule = (session.query(PriceAlertTarget).filter_by(user_id=uid, kind=kind,
                                                         symbol=symbol, side=side)
                .with_for_update().one_or_none())
        push = payload.get("push", rule.push if rule is not None else False)
        if threshold is not None:
            _validate_channels(session, user, email, discord, push)
            if billing.billing_enabled() and (rule is None or rule.threshold is None or rule.triggered_at):
                plan = billing.plan_for(uid, session=session)
                limit = billing.LIMITS[plan]["alerts"]
                count = (session.query(PriceAlertTarget).filter_by(user_id=uid, triggered_at=None)
                         .filter(PriceAlertTarget.threshold.is_not(None)).count())
                if count >= limit:
                    raise RuleError(f"Your plan allows {limit} active target notifications.", 403)
        if rule is None:
            rule = PriceAlertTarget(user_id=uid, kind=kind, symbol=symbol, side=side,
                                    arm_id=uuid4().hex, armed_at=_now())
            session.add(rule)
        if threshold != rule.threshold or (payload.get("rearm") and rule.triggered_at):
            rule.arm_id = uuid4().hex
            rule.armed_at = _now()
            rule.triggered_at = None
        rule.threshold = threshold
        rule.email = email if threshold is not None else False
        rule.discord = discord if threshold is not None else False
        rule.push = push if threshold is not None else False
        session.commit()
        if threshold is None:
            return None
        triggers = _target_triggers(session, uid, target_id=rule.id) if rule.triggered_at else {}
        return _target_view(rule, triggers.get((rule.id, rule.arm_id)))


def _channels(session, user, *, email, discord, push):
    return [name for name, allowed in (
        ("email", email and _email_available(session, user)),
        ("discord", discord and _discord_available(user.id)),
        ("push", push and _push_available(session, user.id)),
    ) if allowed]


def active_symbols():
    """Return distinct stock and crypto identifiers for the independent feed."""
    symbols = {"stock": set(), "crypto": set()}
    with db.get_session() as session:
        targets = (session.query(PriceAlertTarget, models.User)
                   .join(models.User, models.User.id == PriceAlertTarget.user_id)
                   .filter(PriceAlertTarget.threshold.is_not(None), PriceAlertTarget.triggered_at.is_(None)))
        for rule, user in targets:
            if (_channels(session, user, email=rule.email, discord=rule.discord, push=rule.push)
                    and _following(session, user.id, rule.kind, rule.symbol)):
                symbols[rule.kind].add(rule.symbol)

        movers = (session.query(PriceAlertPreference, models.User)
                  .join(models.User, models.User.id == PriceAlertPreference.user_id)
                  .filter(PriceAlertPreference.movers_threshold.is_not(None)))
        for prefs, user in movers:
            if not _channels(session, user, email=prefs.movers_email, discord=prefs.movers_discord,
                             push=prefs.movers_push):
                continue
            watched = (session.query(_kind_column(), models.WatchlistItem.symbol)
                       .filter(models.WatchlistItem.user_id == user.id).distinct())
            for kind, symbol in watched:
                if kind in symbols and (symbol in symbols[kind] or _following(session, user.id, kind, symbol)):
                    symbols[kind].add(symbol)
    return symbols


def _record_event(session, *, channels, **values):
    event = PriceAlertEvent(created_at=_now(), **values)
    session.add(event)
    session.flush()
    session.add_all(PriceAlertDelivery(event_id=event.id, channel=channel,
                                       available_at=event.created_at) for channel in channels)


def _hit_targets(session, kind, symbol, price, observed_at):
    target = PriceAlertTarget
    rules = (session.query(target, models.User).join(models.User, models.User.id == target.user_id)
             .filter(target.kind == kind, target.symbol == symbol, target.triggered_at.is_(None),
                     target.armed_at <= observed_at,
                     or_(and_(target.side == "buy", target.threshold >= price),
                         and_(target.side == "sell", target.threshold <= price)))
             .order_by(target.id).with_for_update(of=target))
    fired = 0
    for rule, user in rules:
        channels = _channels(session, user, email=rule.email, discord=rule.discord, push=rule.push)
        if not channels or not _following(session, user.id, kind, symbol):
            continue
        # Match the generation as well as armed state when two evaluators race.
        claimed = session.execute(update(target).where(
            target.id == rule.id, target.arm_id == rule.arm_id, target.triggered_at.is_(None),
        ).values(triggered_at=observed_at)).rowcount
        if claimed:
            _record_event(session, channels=channels, event_key=f"target:{rule.arm_id}",
                          user_id=user.id, target_id=rule.id, kind=kind, symbol=symbol,
                          rule_type=rule.side, direction="down" if rule.side == "buy" else "up",
                          price=price, threshold=rule.threshold, observed_at=observed_at)
            fired += 1
    return fired


def _hit_movers(session, kind, symbol, price, observed_at, previous_close, session_date, change_pct):
    if kind == "stock":
        if not session_date or not _number(previous_close) or previous_close <= 0:
            return 0
        change_pct = (price - previous_close) / previous_close * 100
    if not _number(change_pct) or change_pct == 0:
        return 0
    direction = "up" if change_pct > 0 else "down"
    prefs = PriceAlertPreference
    item = models.WatchlistItem
    follows = select(item.id).where(item.user_id == prefs.user_id, _kind_column() == kind,
                                    item.symbol == symbol).exists()
    candidates = (session.query(prefs, models.User).join(models.User, models.User.id == prefs.user_id)
                  .filter(prefs.movers_threshold <= abs(change_pct) + 1e-12,
                          prefs.enabled_at <= observed_at, follows)
                  .order_by(prefs.user_id).with_for_update(of=prefs))
    fired = 0
    for rule, user in candidates:
        channels = _channels(session, user, email=rule.movers_email, discord=rule.movers_discord,
                             push=rule.movers_push)
        if not channels or not _following(session, user.id, kind, symbol):
            continue
        # Serialize the cooldown read with event creation on Postgres and SQLite.
        session.execute(update(prefs).where(prefs.user_id == user.id)
                        .values(enabled_at=prefs.enabled_at), execution_options={"synchronize_session": False})
        period = session_date.isoformat() if kind == "stock" else observed_at.isoformat()
        key = f"mover:{user.id}:{kind}:{symbol}:{direction}:{period}"
        events = session.query(PriceAlertEvent.id)
        if kind == "stock":
            duplicate = events.filter_by(event_key=key).first()
        else:
            duplicate = (events.filter_by(user_id=user.id, kind=kind, symbol=symbol,
                                          rule_type="mover", direction=direction)
                         .filter(PriceAlertEvent.observed_at > observed_at - dt.timedelta(hours=24)).first())
        if duplicate:
            continue
        _record_event(session, channels=channels, event_key=key, user_id=user.id,
                      kind=kind, symbol=symbol, rule_type="mover", direction=direction,
                      price=price, threshold=rule.movers_threshold, observed_at=observed_at,
                      previous_close=previous_close if kind == "stock" else None, change_pct=change_pct)
        fired += 1
    return fired


def is_fresh_quote(kind, observed_at, *, now=None):
    if (kind not in _MAX_QUOTE_AGE or not isinstance(observed_at, dt.datetime)
            or observed_at.utcoffset() is None):
        return False
    reference = now.astimezone(dt.UTC).replace(tzinfo=None) if now is not None else _now()
    age = reference - observed_at.astimezone(dt.UTC).replace(tzinfo=None)
    return -dt.timedelta(seconds=10) <= age <= _MAX_QUOTE_AGE[kind]


def evaluate_quote(kind, symbol, price, observed_at, *, previous_close=None, session_date=None,
                   change_pct=None):
    """Evaluate an individual real, provider-timestamped stock or crypto observation."""
    if not _number(price) or price <= 0 or not is_fresh_quote(kind, observed_at):
        return 0
    observed_at = observed_at.astimezone(dt.UTC).replace(tzinfo=None)
    with db.get_session() as session:
        fired = _hit_targets(session, kind, symbol, price, observed_at)
        fired += _hit_movers(session, kind, symbol, price, observed_at,
                             previous_close, session_date, change_pct)
        session.commit()
        return fired


def _claim_delivery(channel):
    """Commit the claim before calling an external provider."""
    from services.price_alert_delivery import discord_configured

    enabled = []
    if os.environ.get("RESEND_API_KEY"):
        enabled.append("email")
    if os.environ.get("TICKERTRACKER_DISCORD_ALERT_USER_ID") and discord_configured():
        enabled.append("discord")
    if webpush.push_delivery_configured():
        enabled.append("push")
    if channel is not None:
        enabled = [name for name in enabled if name == channel]
    if not enabled:
        return None
    now = _now()
    event = PriceAlertEvent
    delivery = PriceAlertDelivery
    with db.get_session() as session:
        row = (session.query(delivery, event).join(event, event.id == delivery.event_id)
               .filter(delivery.status == "pending", delivery.available_at <= now,
                       delivery.channel.in_(enabled))
               .order_by(delivery.available_at, delivery.id)
               .with_for_update(of=delivery, skip_locked=True).first())
        if row is None:
            return None
        item, trigger = row
        if trigger.created_at < now - _DELIVERY_WINDOW:
            item.status = "expired"
        elif not _delivery_allowed(session, item.channel, trigger):
            item.status = "cancelled"
        else:
            claimed = session.execute(update(delivery).where(
                delivery.id == item.id, delivery.status == "pending",
            ).values(status="sending", lease_until=now + _LEASE, attempts=delivery.attempts + 1))
            if not claimed.rowcount:
                return None
        user = session.get(models.User, trigger.user_id)
        recipient = user.email if user else None
        session.commit()
        return item, trigger, recipient


def _delivery_allowed(session, channel, trigger):
    user = session.get(models.User, trigger.user_id)
    if not user or not _following(session, user.id, trigger.kind, trigger.symbol):
        return False
    if trigger.target_id is not None:
        rule = session.get(PriceAlertTarget, trigger.target_id)
        if not rule or trigger.event_key != f"target:{rule.arm_id}":
            return False
        email, discord, push = rule.email, rule.discord, rule.push
    else:
        prefs = session.get(PriceAlertPreference, user.id)
        if not prefs or prefs.movers_threshold is None or prefs.enabled_at > trigger.created_at:
            return False
        email, discord, push = prefs.movers_email, prefs.movers_discord, prefs.movers_push
    return channel in _channels(session, user, email=email, discord=discord, push=push)


def _deliver_browser_push(uid, event):
    from services.price_alert_delivery import DeliveryError, _message

    with db.get_session() as session:
        subscriptions = (session.query(models.PushSubscription)
                         .filter_by(user_id=uid).order_by(models.PushSubscription.id.desc()).all())
    if not subscriptions:
        raise DeliveryError("This account has no enrolled browser")

    message = _message(event)
    label, detail = message.details[0]
    payload = {"title": message.title, "body": f"Observed price: {message.price}\n{label}: {detail}",
               "url": "/crypto" if event["kind"] == "crypto" else f"/ticker/{event['symbol']}"}

    def send(subscription):
        try:
            webpush.deliver_push({"endpoint": subscription.endpoint, "p256dh": subscription.p256dh,
                                  "auth": subscription.auth}, payload)
        except webpush.PushDeliveryError as error:
            return error
        return None

    with ThreadPoolExecutor(max_workers=min(4, len(subscriptions))) as pool:
        outcomes = list(pool.map(send, subscriptions))

    expired = [sub for sub, error in zip(subscriptions, outcomes) if error is not None and error.expired]
    if expired:
        with db.get_session() as session:
            for sub in expired:
                session.query(models.PushSubscription).filter_by(
                    id=sub.id, user_id=uid, endpoint=sub.endpoint, p256dh=sub.p256dh, auth=sub.auth,
                ).delete()
            session.commit()

    accepted = outcomes.count(None)
    if accepted:
        return f"web-push:{accepted}"
    if any(error.unknown for error in outcomes):
        raise DeliveryError("Browser push outcome is unknown", unknown=True)
    if all(error.expired or error.retryable for error in outcomes) and any(error.retryable for error in outcomes):
        delay = max((error.retry_after or 0) for error in outcomes)
        raise DeliveryError("Browser push was temporarily unavailable", retryable=True, retry_after=delay)
    raise DeliveryError("No browser accepted the notification")


def _finish_delivery(item, trigger, *, provider_id=None, error=None):
    delivery = PriceAlertDelivery
    now = _now()
    values = {"status": "sent", "provider_id": provider_id, "lease_until": None}
    if error:
        values["status"] = "unknown" if error.unknown else "failed"
        if error.retryable and not error.unknown and item.attempts < _MAX_ATTEMPTS:
            backoff = max(2 ** item.attempts, error.retry_after or 0)
            delay = dt.timedelta(seconds=min(backoff, _DELIVERY_WINDOW.total_seconds()))
            if now + delay <= trigger.created_at + _DELIVERY_WINDOW:
                values.update(status="pending", available_at=now + delay)
    with db.get_session() as session:
        statuses = ("sending", "unknown") if provider_id else ("sending",)
        updated = session.execute(update(delivery).where(delivery.id == item.id,
                                  delivery.status.in_(statuses),
                                  delivery.attempts == item.attempts).values(**values)).rowcount
        if item.channel == "discord" and error and error.retry_after is not None:
            # The destination is a single webhook shared by both workers.
            resume = now + dt.timedelta(seconds=min(error.retry_after, _DELIVERY_WINDOW.total_seconds()))
            session.execute(update(delivery).where(delivery.channel == "discord", delivery.status == "pending",
                                                   delivery.available_at < resume).values(available_at=resume))
        session.commit()
    if updated and error and values["status"] != "pending":
        logger.warning("Price alert delivery %s (%s): %s", item.id, item.channel, values["status"])
    return bool(updated)


def drain_deliveries(limit=20, *, channel=None):
    """Attempt due deliveries independently and record confirmed or uncertain outcomes."""
    from services.price_alert_delivery import DeliveryError, deliver_discord, deliver_email

    with db.get_session() as session:
        # A process can exit after the provider accepts the message and before
        # the receipt is stored. A retry in that case could send a duplicate.
        delivery = PriceAlertDelivery
        now = _now()
        expired_claims = session.execute(update(delivery).where(delivery.status == "sending",
                            delivery.lease_until <= now).values(status="unknown", lease_until=None)).rowcount
        expired_events = select(PriceAlertEvent.id).where(PriceAlertEvent.created_at < now - _DELIVERY_WINDOW)
        session.execute(update(delivery).where(delivery.status == "pending",
                        delivery.event_id.in_(expired_events)).values(status="expired"))
        session.commit()
        if expired_claims:
            logger.warning("Price alert delivery leases expired with unknown outcomes: %s", expired_claims)
    sent = 0
    for _ in range(limit):
        claimed = _claim_delivery(channel)
        if claimed is None:
            break
        item, trigger, recipient = claimed
        if item.status != "sending":
            continue
        event = {name: getattr(trigger, name) for name in (
            "kind", "symbol", "rule_type", "price", "threshold", "direction", "previous_close", "change_pct",
        )}
        event["observed_at"] = trigger.observed_at.replace(tzinfo=dt.UTC)
        try:
            if item.channel == "email":
                provider_id = deliver_email(event, recipient, str(item.id))
            elif item.channel == "discord":
                provider_id = deliver_discord(event, str(item.id))
            else:
                provider_id = _deliver_browser_push(trigger.user_id, event)
        except DeliveryError as error:
            _finish_delivery(item, trigger, error=error)
        else:
            sent += _finish_delivery(item, trigger, provider_id=provider_id)
    return sent
