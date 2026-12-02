# backend/tests/test_digest_service.py
import datetime as dt

import db, models
import services.digest as dg
from services import premium


def test_build_digest_html_lists_symbols():
    html = dg.build_digest_html("Sam", [
        {"symbol": "AAPL", "price": 283.78, "change_pct": 1.2},
        {"symbol": "NVDA", "price": 192.53, "change_pct": -0.8},
    ])
    assert "AAPL" in html and "NVDA" in html
    assert "Sam" in html


def test_digest_escapes_user_name_and_symbol():
    # A name (and symbol) containing HTML must be escaped, not rendered raw.
    html = dg.build_digest_html('<script>alert(1)</script>', [
        {"symbol": "<b>X</b>", "price": 10.0, "change_pct": 1.0},
    ])
    assert "<script>" not in html
    assert "&lt;script&gt;" in html
    assert "<b>X</b>" not in html
    assert "&lt;b&gt;X&lt;/b&gt;" in html


def test_send_weekly_digest_only_opted_in(monkeypatch):
    sent = []
    def fake_quote(syms): return ({s: {"price": 10.0, "change_pct": 1.0} for s in syms}, "t")
    def fake_send(to, subject, html): sent.append(to); return True
    dg._seed_for_test(email="in@e.com", news_digest=True, symbol="AAPL")
    dg._seed_for_test(email="out@e.com", news_digest=False, symbol="AAPL")
    n = dg.send_weekly_digest(quote_fn=fake_quote, send_fn=fake_send)
    assert n == 1
    assert sent == ["in@e.com"]


def test_locked_overflow_items_excluded_from_active_symbols(monkeypatch):
    """Free user with 17 items (indices 15,16 locked): locked overflow tickers
    must NOT appear in active_symbols, which is what the digest uses to filter
    its payload. (The digest send itself is now Pro-only — see the test below —
    so locked exclusion is verified directly on the underlying mechanism.)"""
    from services import watchlists as _wl
    # Locked-ness only applies when billing is enabled AND the user isn't Pro.
    monkeypatch.setenv("BILLING_ENABLED", "1")
    # Reset DB for clean state
    models.Base.metadata.drop_all(db.engine)
    models.Base.metadata.create_all(db.engine)

    with db.get_session() as s:
        u = models.User(email="dlock@e.com", name="D", email_verified=True)
        s.add(u); s.flush()
        s.add(models.Settings(user_id=u.id, news_digest=True,
                              unsub_token="tok-digest-test"))
        wl = models.Watchlist(user_id=u.id, name="My Watchlist", position=0)
        s.add(wl); s.flush()
        for i in range(17):
            s.add(models.WatchlistItem(
                user_id=u.id, watchlist_id=wl.id, symbol=f"DK{i}", position=i,
            ))
        s.commit()
        uid = u.id

    active = set(_wl.active_symbols(uid))
    # Active symbols (DK0..DK14) must be present; locked (DK15, DK16) excluded.
    assert len(active) == premium.FREE_MAX_ACTIVE_ITEMS
    for i in range(premium.FREE_MAX_ACTIVE_ITEMS):
        assert f"DK{i}" in active, f"Active symbol DK{i} missing from active_symbols"
    for locked_sym in ("DK15", "DK16"):
        assert locked_sym not in active, (
            f"Locked symbol {locked_sym} leaked into active_symbols"
        )


def test_digest_skips_non_pro_users():
    import db, models
    import services.digest as digest
    # Two opted-in verified users; only one is Pro.
    with db.get_session() as s:
        pro = models.User(email="pro_dg@example.com", name="P", email_verified=True)
        free = models.User(email="free_dg@example.com", name="F", email_verified=True)
        s.add(pro); s.add(free); s.flush()
        s.add(models.Settings(user_id=pro.id, news_digest=True))
        s.add(models.Settings(user_id=free.id, news_digest=True))
        s.add(models.WatchlistItem(user_id=pro.id, symbol="AAPL"))
        s.add(models.WatchlistItem(user_id=free.id, symbol="AAPL"))
        s.add(models.BillingSubscription(user_id=pro.id, status="active", plan="pro"))
        s.commit()
    sent = []
    n = digest.send_weekly_digest(
        quote_fn=lambda syms: ({s: {"price": 1.0, "change_pct": 0.0} for s in syms}, "mock"),
        send_fn=lambda to, subj, html: sent.append(to) or True,
    )
    assert n == 1 and sent == ["pro_dg@example.com"]


def _seed_daily(email, *, verified=True, plan="pro", weekly=False):
    with db.get_session() as s:
        user = models.User(email=email, email_verified=verified, plan=plan)
        s.add(user)
        s.flush()
        s.add(models.Settings(user_id=user.id, daily_digest=True, news_digest=weekly))
        s.commit()
        return user.id


def test_daily_digest_uses_eastern_time_and_dedupes_successful_delivery():
    uid = _seed_daily("daily@example.com")
    _seed_daily("free@example.com", plan="free")
    _seed_daily("unverified@example.com", verified=False)
    sent = []

    def run(month, hour):
        now = dt.datetime(2026, month, 8, hour, 3, tzinfo=dt.timezone.utc)
        return dg.send_daily_digest(now=now, send_fn=lambda *args: sent.append(args) or True)

    assert run(1, 21) == 0   # 4 p.m. EST
    assert run(1, 22) == 1
    assert run(1, 22) == 0   # same Eastern date
    assert run(7, 21) == 1   # 5 p.m. EDT
    assert run(7, 22) == 0
    assert [row[0] for row in sent] == ["daily@example.com"] * 2
    assert all("daily digest" in row[1] and "/daily" in row[2] for row in sent)
    with db.get_session() as s:
        assert s.get(models.Settings, uid).last_daily_digest_on == dt.date(2026, 7, 8)


def test_daily_digest_can_retry_a_failed_send_and_opt_out_independently():
    uid = _seed_daily("both@example.com", weekly=True)
    now = dt.datetime(2026, 11, 30, 22, tzinfo=dt.timezone.utc)
    assert dg.send_daily_digest(now=now, send_fn=lambda *_: False) == 0
    assert dg.send_daily_digest(now=now, send_fn=lambda *_: True) == 1
    with db.get_session() as s:
        token = s.get(models.Settings, uid).unsub_token
    assert dg.unsubscribe(token, "daily")
    with db.get_session() as s:
        st = s.get(models.Settings, uid)
        assert not st.daily_digest and st.news_digest
        st.daily_digest = True
        s.commit()
    assert dg.unsubscribe(token)
    with db.get_session() as s:
        st = s.get(models.Settings, uid)
        assert st.daily_digest and not st.news_digest


def test_digest_omits_mock_equity_quotes_and_preserves_real_crypto_quotes():
    uid = _seed_daily("mixed@example.com", weekly=True)
    with db.get_session() as s:
        s.add_all([
            models.WatchlistItem(user_id=uid, symbol="ORCL", kind="stock"),
            models.WatchlistItem(user_id=uid, symbol="bitcoin", kind="crypto", coin_name="Bitcoin"),
            models.WatchlistItem(user_id=uid, symbol="bitcoin", kind="crypto", coin_name="Bitcoin"),
        ])
        s.commit()
    captured = []
    crypto_symbols = []

    def crypto_quotes(symbols):
        crypto_symbols.extend(symbols)
        return {"bitcoin": {"price": 1000.0, "change_pct": -2.75}}

    assert dg.send_weekly_digest(
        quote_fn=lambda _: ({"ORCL": {"price": 115.0, "change_pct": 8.0}}, "mock"),
        crypto_quote_fn=crypto_quotes,
        send_fn=lambda *args: captured.append(args) or True,
    ) == 1
    assert crypto_symbols == ["bitcoin"]
    assert "ORCL" not in captured[0][2]
    assert "Bitcoin" in captured[0][2] and "-2.75% 24h" in captured[0][2]
