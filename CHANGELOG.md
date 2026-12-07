# Changelog

All notable changes to Ticker Tracker are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Restored browser notification enrollment in Settings by reading the server's public push key response.
- Kept chart timeframe controls within narrow screens and retried market data after the provider cooldown.

### Added

- Added a saved-alert list with per-channel delivery outcomes, ticker shortcuts, and a notification settings overview.
- Added independent daily and weekly digest preferences, a draggable watchlist mover threshold, and browser delivery for target and mover alerts.
- Added account-specific complimentary Pro access alongside paid plans.

- One-shot buy and sell price notifications and configurable watchlist mover alerts via email and an account-scoped Discord webhook, with a live price worker and scheduled fallback.
- Independent buy and sell targets with directional reached states, target-distance sorting, and explicit editing across saved and shared watchlists.
- One ticker finder for browsing, tracking, list additions, and stock comparisons.
- Publisher marks and a diversified article mix for company and market news.

### Changed

- Added source publication and retrieval times to news and labeled cached headlines.
- Based watchlist mood, Pulse headline sentiment, and ticker news signals on fresh ticker-specific headlines. The watchlist shows coverage gaps for stale or unavailable data.
- Aligned company and market news with the documented 10-minute cache.
- Prioritized ticker prices and charts, deferred secondary panels, and batched visible watchlist and At-a-Glance market data.
- Added cache-first market display requests with timestamps, background refresh, and retry states for unavailable data. Split frontend code by page and enabled long-lived caching for versioned assets.
- Embedded Finviz's All Stocks heatmap on Home and Map when no native full-market feed is configured, with separate coverage labels for sample market statistics.
- Switched Market Home, Map, and Sectors to a shared exchange-wide U.S. stock feed with a searchable listings directory, cap-weighted map, and explicit quote coverage.
- Made the home dashboard a market overview with benchmark ETFs, stock breadth, a heatmap, movers, sector snapshots, and headlines. Ticker charts retain their own routes. The populated heatmap resizes with the viewport.
- Updated the website, install icons, and social previews with the TickerTracker brand assets.
- Separated the periwinkle interface accent from green and red market direction, and clarified price target labels and alert statuses.
- Grouped digest schedules and added watchlist mover slider shortcuts with a saved-rule summary.
- Price quote fallback logs report provider errors without credential-bearing request URLs.
- Made Compare, measured Pulse trends, Contact us, the Ticker Tracker mark, and watchlist movers easier to find.
- Standardized the app on dark mode and added the official Google identity mark to sign-in.
- Reduced cold-load request duplication with correct initial-route selection, frontend request coalescing, deferred sparkline loading, backend cache single-flight, and parallel Pulse inputs.

> **Platform expansion (in progress).** A multi-batch buildout across core data, portfolio,
> engagement, and security. Batch A below; subsequent batches follow.

## [1.25.1] — 2026-06-30

> **Platform expansion — e2e hardening + two crash fixes.** Browser-level Playwright
> coverage for the new surfaces surfaced two real crashes that unit tests (single-state
> jsdom renders) could not.

### Fixed

- **Settings page crash (React #310)** for authenticated users: `usePushSubscription`,
  `useTwoFactor`, and `usePasskey` were called *after* the unauthenticated early-return, so
  the hook count changed across the unauth→auth transition. Hoisted all three above the guard.
- **Home-page crash on incomplete Pulse data**: `PulseDial` / `PulseWhy` called
  `band.toUpperCase()` / `components.map()` on a pulse object that was present but missing
  fields, crashing the whole view. Both now require a complete pulse before rendering.

### Added

- **Playwright e2e coverage** for the expansion surfaces (`auth`, `holdings`, `settings`,
  `watchlist` specs): OAuth-provider button gating, TOTP challenge step, allocation-mode
  toggle, dividends + benchmark panels, the new watchlist grid columns, and the Security
  card. Full suite green (52 tests).

### Changed

- Minor `vite build` strict-type fixes (`AuthScreen`, `usePushSubscription`, `streamHelpers`)
  that `tsc --noEmit` did not flag; `data-testid="alloc-center-label"` added to the Holdings
  allocation donut for a stable e2e locator.

## [1.25.0] — 2026-06-30

> **Platform expansion — Batch E2: TOTP 2FA + passkey entrypoint.** Optional
> time-based two-factor auth with recovery codes, and a feature-gated WebAuthn scaffold.

### Added

- **TOTP two-factor authentication** (`backend/auth/twofactor.py`): enroll
  (`POST /api/2fa/setup` → secret + `otpauth://` URI), confirm (`POST /api/2fa/verify` →
  enables 2FA, returns one-time **recovery codes**), `disable`, and `status` endpoints. The
  TOTP secret is stored **encrypted at rest** (reuses Batch E1's `EncryptedString`); recovery
  codes are Argon2-hashed and single-use. Login now returns a `two_factor_required` challenge
  with a 5-minute `itsdangerous` token, exchanged at `POST /api/auth/2fa` for the session
  (TOTP code **or** a recovery code). **Users without 2FA are unaffected** — the existing login
  path is unchanged (covered by `test_login_no_2fa_path_unchanged`).
- **Frontend 2FA**: a Security section in Settings (QR enrolment via the `qrcode` dep,
  verify, recovery-code display, disable) and a TOTP challenge step in `AuthScreen`.
- **WebAuthn / passkey entrypoint** (`backend/auth/webauthn_auth.py`): real but feature-gated
  register/auth begin+complete endpoints + `WebAuthnCredential` model + a Settings "Add a
  passkey" button. Gated on `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` (+ the `webauthn` lib) —
  returns `{enabled:false}` when unconfigured rather than faking success.

### Security

- **2FA setup step-up guard**: `POST /api/2fa/setup` now refuses to rotate the TOTP secret
  while 2FA is already enabled (returns 400 — must `/disable` first, which requires a current
  factor). Prevents a hijacked session from silently resetting a victim's working 2FA.

### Notes

- New deps (guarded imports): `pyotp`, `webauthn`. New env vars: `WEBAUTHN_RP_ID`,
  `WEBAUTHN_RP_NAME`, `WEBAUTHN_ORIGIN`. Migration `ii01_2fa_webauthn` (totp columns +
  `recovery_codes` + `webauthn_credentials`); new columns are nullable/defaulted.

## [1.24.0] — 2026-06-30

> **Platform expansion — Batch E1: field encryption + Apple Sign In.** AES-256-GCM
> at-rest encryption for PII and a second OAuth provider.

### Added

- **AES-256-GCM field encryption** (`backend/auth/crypto.py`): `encrypt`/`decrypt` (fresh
  per-value nonce, `ENCRYPTION_KEY` from env) plus an `EncryptedString` SQLAlchemy
  `TypeDecorator`. Applied to `User.phone` (PII). A `gcm1:` version marker makes encryption
  **backward-compatible**: legacy plaintext rows read verbatim, decrypt failures degrade
  gracefully (logged, never a 500), and an unset key = transparent passthrough for dev.
- **Sign in with Apple** (`backend/auth/apple.py`): Authlib provider with Apple's required
  short-lived **ES256 client-secret JWT** (`build_client_secret`), `form_post` callback,
  first-auth name handling, linked via the existing `OAuthIdentity` (`provider='apple'`).
  New `GET /api/auth/providers` reports which OAuth providers are configured; `AuthScreen`
  renders the Google/Apple buttons accordingly. All env-gated (`APPLE_CLIENT_ID/TEAM_ID/
  KEY_ID/PRIVATE_KEY`) — hidden when unconfigured, so current behavior is unchanged.

### Changed

- OAuth user find-or-create centralized in `auth/oauth_common.py`; Google delegates to it
  with identical behavior.

### Notes

- New env vars: `ENCRYPTION_KEY` (urlsafe-base64 of 32 bytes; absent = passthrough),
  `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (.p8 contents).
  No DB migration — `EncryptedString` is backed by the existing `String` column.

## [1.23.0] — 2026-06-30

> **Platform expansion — Batch D: real-time streaming + optional Redis.** A backend
> Finnhub WebSocket ingestion pipeline with reconnect/backoff + circuit breaker, an
> opt-in SSE bridge to the browser, and a shared Redis cache backend. **All opt-in and
> env-gated — with no env set, runtime behavior is unchanged (60s poll + in-process cache).**

### Added

- **Backend Finnhub WebSocket ingestion** (`providers/finnhub_ws.py`, `services/stream.py`):
  a daemon-thread WS client (guarded `websocket-client` import) that feeds the latest trade
  prices into the cache. Resilience: tested **exponential backoff** (`backoff_delay`) and a
  tested **circuit breaker** (closed/open/half-open with injected clock). Gated on
  `FINNHUB_STREAM_ENABLED` — a no-op otherwise. Provider stays backend-side (never the browser).
- **SSE browser bridge**: `GET /api/stream/quotes` (env-gated `text/event-stream`) +
  `GET /api/stream/status`. Frontend `hooks/useQuoteStream.ts` checks status, opens an
  `EventSource`, merges quotes via the existing flash path, and reconnects with backoff +
  a circuit breaker — **falling back to the always-on 60s poll** on failure or when disabled.
  Pure tested helpers `streamBackoff` + `StreamCircuitBreaker`.
- **Optional Redis cache backend** (`cache.py`): when `REDIS_URL` is set, `cached()` uses Redis
  (JSON-serialized, shared across instances) with the same stale-while-error semantics;
  otherwise the in-process LRU is used unchanged. Guarded `redis` import with transparent fallback.

### Notes

- Each SSE connection occupies one gunicorn sync worker for its lifetime; before enabling in
  production, raise worker count or switch to gevent/eventlet, and tune `SSE_MAX_TICKS` /
  `SSE_TICK_INTERVAL`. WS price injection preserves `prev_close`/OHLC baselines (no partial quotes).

## [1.22.0] — 2026-06-30

> **Platform expansion — Batch C2: dividends + index benchmarking.** Real dividend
> projections from holdings and a portfolio-vs-benchmark performance overlay.

### Added

- **Dividend tracking** (`services/dividends.py`, route `GET /api/portfolio/dividends`):
  projects upcoming/recent dividends per held symbol (ex-date, per-share, shares, total,
  upcoming/paid status) and an annual-income estimate, sourced from Yahoo dividend history
  (24h cache, non-fatal on failure, deterministic `mock.py` fallback). Pure tested helpers
  `project_dividends` / `annual_income_estimate`. New **Dividends panel** in the Holdings view.
- **Index benchmarking** (`services/benchmark.py`, route `GET /api/portfolio/benchmark`):
  normalized %-growth overlay of the portfolio vs **SPY** or **QQQ** over a timeframe, built
  from real Yahoo price history. New **Portfolio vs Benchmark** chart (`charts/BenchmarkChart.tsx`)
  in the Holdings view with index + timeframe toggles. Pure tested helpers `normalize_pct` /
  `portfolio_value_series`.

### Notes

- The benchmark overlay is a **current-holdings backtest** — it assumes today's holdings were
  held across the whole window (historical positions aren't stored). This assumption is shown
  as an always-visible disclaimer in the API response and the chart UI, per the no-fabrication rule.

## [1.21.0] — 2026-06-29

> **Platform expansion — Batch C1: transaction ledger + P&L engine.** A real
> average-cost transaction ledger feeding a server-side profit/loss engine.

### Added

- **Transaction ledger** (`Transaction` model + `services/portfolio.py`): records buys/sells
  with **fees**, updating each `Holding` via the **average-cost method** — buy fees raise the
  cost basis; sells realize `qty*(price−avg_cost)−fees`; overselling is rejected. Accumulated
  `realized_pnl` and `fees_paid` are stored on the `Holding` row. Pure tested helpers
  `apply_buy` / `apply_sell`. Routes: `GET`/`POST /api/transactions`.
- **Backend P&L engine** (`compute_pnl`, route `GET /api/portfolio/pnl`): per-position and
  portfolio totals for cost basis, market value, unrealized $/%, **daily P&L from the real
  previous close** (`(price − prev_close) × shares`; 0 when prev_close is unavailable — never
  fabricated), realized P&L, and fees. Pure tested helper `position_pnl`.

### Changed

- **Holdings/Portfolio view** now consumes `/api/portfolio/pnl` for an accurate, prev_close-based
  TODAY figure (replacing the day-% approximation) and surfaces realized-P&L and fees-paid cards
  when non-zero.

### Notes

- Average-cost (not FIFO/specific-ID) accounting is used deliberately — per-lot tax accounting
  was deferred with the tax-loss-harvesting feature. A transactions-entry UI is a tracked
  follow-up (API + client methods are already wired).

## [1.20.0] — 2026-06-29

> **Platform expansion — Batch B: alert depth + web push.** Two new server-evaluated
> alert rules and a browser-push delivery channel alongside the existing email path.

### Added

- **Volume-spike alerts**: opt-in per-watchlist-item rule (`WatchlistItem.vol_spike_pct`)
  that fires when the latest daily volume exceeds the trailing ~20-session average by the
  configured percent. Volume sourced from Yahoo daily history (Finnhub `/quote` reports 0).
  Pure tested helper `volume_spike_triggered()`.
- **Upcoming-earnings alerts**: opt-in rule (`WatchlistItem.earnings_days`) that fires when
  a symbol's next earnings date is within X days, de-duplicated per event via `AlertLog`.
  Pure tested helper `earnings_within()`.
- **Web push delivery channel**: new `PushSubscription` model + `/api/push/{vapid-public-key,
  subscribe,unsubscribe}` routes, a guarded `providers/webpush.py` (no-op when `pywebpush`
  or VAPID env keys are absent), a `frontend/public/sw.js` service worker, a
  `usePushSubscription` hook, and a Settings toggle. Alert fires now also send a best-effort
  web push (pruning expired 404/410 subscriptions).

### Changed

- `services/alerts.py` reworked to evaluate price, volume-spike, and earnings rules in one
  cron pass; alert emails `html.escape` the symbol (injection defense). `AlertLog.alert_kind`
  records the rule type for per-kind dedup.

### Notes

- Web push is dormant until `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_CLAIMS_EMAIL`
  are set and `pywebpush` is installed (pinned in `backend/requirements.txt`); the guarded
  import keeps the app and tests running without it.

## [1.19.0] — 2026-06-29

> **Platform expansion — Batch A: analytics & engagement quick wins.** Extends existing
> charting, portfolio, watchlist, and alert surfaces — no new infrastructure.

### Added

- **Chart timeframes 5D / YTD / MAX** on top of the existing 1D–5Y set
  (`ChartControls.tsx`, backed by new `yahooquery` period mappings in
  `backend/providers/yahoo.py`: `5D→5d/15m`, `YTD→ytd/1d`, `MAX→max/1mo`).
- **Allocation grouping** on the Holdings/Portfolio donut: toggle between
  **Position**, **Sector** (from `UNIVERSE[sym].sector`), and **Asset Class**
  (Crypto vs Stocks). Pure, tested aggregator in `frontend/src/lib/allocation.ts`.
- **Daily change-$ column and per-row sparkline** in the multi-watchlist manage grid
  (`ManageWatchlist.tsx`), mirroring the sidebar watchlist. New tested helper
  `frontend/src/lib/dailyChg.ts`.
- **In-app toast system** (`state/toastStore.ts` + `components/Toaster.tsx`): alert
  threshold crossings detected during the quote poll now raise an in-app toast on first
  transition (tested helper `frontend/src/lib/alertDetect.ts`); the ad-hoc "Copied!" toast
  is unified onto the same system.
## [1.18.7] — 2026-06-30

> **WCAG 2.1 AA accessibility batch.** Six items from the hf-engineer deepscan:
> focus trap + dialog semantics on auth and upgrade modals, screen-reader
> announcements for auth errors, improved dark-theme contrast, and keyboard/touch
> accessible signal chips.

### Added

- **`useFocusTrap` hook** (`frontend/src/hooks/useFocusTrap.ts`): reusable, dependency-free
  focus-trap that constrains Tab/Shift-Tab within a modal, moves focus to the first
  focusable element on open, returns focus to the trigger element on close, and fires
  an optional `onEscape` callback (WCAG 2.1.2).

### Changed

- **Auth modal — focus trap** (A2): `AuthScreen.tsx` now uses `useFocusTrap`; Tab/Shift-Tab
  cycle within the modal only; Escape closes the modal; focus returns to the opener.
- **Auth modal — dialog semantics** (A3): modal container has `role="dialog"`,
  `aria-modal="true"`, and `aria-labelledby="auth-title"`; title changed from `<span>`
  to `<h2 id="auth-title">` (WCAG 4.1.2).
- **Auth errors — live region** (A4): all four error spans gain `role="alert"` and
  `aria-live="assertive"` so screen readers announce errors on appearance; submit buttons
  reference the error via `aria-describedby` when one is present (WCAG 4.1.3).
- **Upgrade modal — dialog semantics + focus trap** (A10): `UpgradePrompt.tsx` gains
  `role="dialog"`, `aria-modal="true"`, `aria-labelledby="upgrade-title"`, `<h2>`
  title, and the same `useFocusTrap` hook (WCAG 4.1.2).
- **Dark-theme `--tx3` contrast** (A8): `tokens.ts` dark-palette `tx3` changed from
  `#5b626c` (~3.0:1 on `--card` `#14171c`) to `#7a8290` (~4.57:1 on `#14171c`,
  ~4.88:1 on `--bg` `#0a0b0d`) — both clear the 4.5:1 AA threshold. Light-theme
  `tx3` (`#8b93a0`) unchanged (WCAG 1.4.3).
- **Signal chips — keyboard/touch accessible detail** (A9): `SignalChips.tsx` converts
  each chip from a `<span title="…">` to a `<button>` with `aria-describedby` pointing
  to a `role="tooltip"` span; tooltip is visible on hover and keyboard focus; chips gain
  `data-testid="signal-chip-{key}"` (WCAG 1.3.1 / 2.5.3).

## [1.18.6] — 2026-06-30

> **Mobile nav parity + Alerts empty-state CTA.** Closes two IA findings from the
> hf-engineer deepscan: mobile hamburger now reaches the same mounted views as
> desktop, and the Alerts empty state gives authenticated users a direct path to
> set their first alert.

### Added

- **Alerts in mobile hamburger** (F6): the hamburger menu now includes an "Alerts"
  entry when the user is signed in, matching the mounted view set available on
  desktop. `data-testid="mobile-nav-alerts"` added for e2e targeting.
- **Alerts empty-state CTA** (F7): authenticated users with no alerts now see a
  "Manage watchlist" button (`data-testid="alerts-empty-cta"`) that navigates
  directly to the Manage Watchlist view where alert price targets are configured.
  Previously the empty state was a dead-end text message.

### Changed

- **Mobile current-view label** now correctly displays "Alerts" and "Portfolio"
  when those views are active (previously fell back to "Ticker Tracker").

## [1.18.5] — 2026-06-30

### Added

- **F4 — Market-status pill + quote-age on StockHeader** (`StockHeader.tsx`): The 32px
  price now renders inside an `aria-live="polite" aria-atomic="true"` region so screen
  readers announce price updates on each poll cycle (WCAG A7). A market-status pill
  (OPEN / PRE-MARKET / AFTER-HOURS / CLOSED) appears inline near the price — sourced
  from the real backend `get_market_status()` computation (US Eastern time, via
  `pollQuotes → /api/quotes`), conveyed via text + color to satisfy WCAG 1.4.1. An
  "as of HH:MM" freshness label also renders whenever `quotesFetchedAt` is set. The
  pill is hidden (null config) while status is still `'Unknown'` (pre-first-poll).
  Known limitation: market holidays are not accounted for — the backend has no holiday
  calendar, so the pill shows OPEN on NYSE holidays.

- **F13 — Per-symbol `fetchedAt` on Quote objects** (`types.ts`, `store.ts`,
  `KeyStats.tsx`): Each `Quote` entry in the store is stamped with the batch
  `fetchedAt` timestamp from the poll round that produced it. `KeyStats` now reads
  `q.fetchedAt` (falling back to the global `quotesFetchedAt`) so the staleness label
  is accurate per-symbol if polling behavior ever diverges across symbols. All symbols
  in a single `pollQuotes` batch share the same timestamp (honest — they are fetched
  together).

### Changed

- **F16 — Holdings broker copy** (`Holdings.tsx`): "synced from {broker}" changed to
  "via {broker}" — the holdings API returns no sync timestamp, so the previous wording
  falsely implied a known recency. No time is invented or hardcoded.

## [1.18.4] — 2026-06-30

### Fixed

- **P1 data-integrity: Strategy KPI cards were hardcoded fiction** (`Strategy.tsx`): The KPI
  banner (Sharpe ratio, Max Drawdown, Win Rate, Risk/Reward, Trend Strength) and the
  algo-health sidebar (Circuit Breakers, System Health, Execution Quality) displayed static
  seed numbers alongside a live positions table, giving users the false impression these were
  real metrics. No algo backend or portfolio-performance endpoint exists in the store or API.
  All fabricated values replaced with `—`. Page subtitle updated to "Portfolio overview —
  positions use live prices; algo metrics require a connected trading backend." A "Simulated
  metrics" disclosure note added below the KPI group and inside the Execution Quality card.

- **P1 data-integrity: Market Overview index cards and sector bars showed seed data as live**
  (`MarketViews.tsx`): Index cards (SPX, NDX, DJI, RUT, VIX) and sector performance bars
  in the Overview and Sectors sub-tabs rendered static values from `market.ts` (hardcoded
  numbers and a `hashStr`-based fake `sectorPerf()`) with no indication they were not live.
  No real-time index or sector endpoint exists in the API or store. All prices, change
  percentages, bar fills, and heatmap cells replaced with `—`/empty bars. A "Simulated
  data — live market index quotes coming soon" disclosure note added after the index card
  group and within each sector section. Removed unused `sectorPerf` and `heatColor` imports.

## [1.18.3] — 2026-06-29

### Fixed

- **P0 data-integrity: Deep Dive fabricated ratios** (`AtAGlance.tsx`): The Fundamentals
  sub-tab was computing P/S, P/B, PEG, EBITDA, FCF Yield, ROIC, Gross Margin, and
  Net Debt/EBITDA by ad-hoc arithmetic on unrelated fields (`beta`, `market_cap`,
  `dividend_yield`, `pe`), presenting invented numbers as real financial ratios. All eight
  fabricated columns now render `—` (the project-standard "no data" state). P/E remains,
  as it is a genuine backend field. A disclosure note — "Extended ratios require a premium
  data feed — coming soon." — is shown in the table footer.

- **P0 UX: Alert direction had no UI control** (`ManageWatchlist.tsx`): The watchlist
  alert section had an `alert_price` input and an ON/OFF toggle, but no way to set
  `alert_dir` (above/below). Users could only create stop-loss/downside alerts by editing
  the DB directly. Added an accessible "↑ Above / ↓ Below" segmented control using
  `<button>` elements with `aria-pressed` and `data-testid` attributes. Direction is
  persisted immediately via the existing `updateListWatch` optimistic update path. The
  Alerts view already reads `alert_dir` correctly and required no change.

## [1.18.2] — 2026-06-30

> **Market Map drill-down perf.** Three targeted fixes eliminate redundant O(n log n)
> treemap layout recalculations on hover and on every 60s quote poll.

### Performance

- **Memoize squarify layout** (`Treemap.tsx`): `squarify` is now wrapped in `useMemo`
  keyed on `[items, width, height]`. Previously the full layout ran on every hover
  event (`setTip` state change) — now it runs only when tile geometry actually changes.
- **Stop quote poll from rebuilding the map** (`MarketViews.tsx`): `mapItems` is now
  `useMemo`'d keyed on `[universe, sector, exchange, crypto]`. The previous
  `useStore((s) => s.quotes)` subscription caused a full rebuild of the 96-tile array
  and a cascading re-layout on every 60s poll. `stockTip` now reads the live price
  lazily via `useStore.getState()` at hover time — satisfying the accurate-numbers rule
  (price visible once a real quote loads) without triggering re-renders.
- **React.memo boundary** (`Treemap.tsx`, `MarketViews.tsx`): `Treemap` is wrapped in
  `React.memo`; `stockTip` and `cryptoTip` are wrapped in `useCallback` with correct
  dep arrays so the memo'd child isn't defeated by new closure identities on unrelated
  renders (e.g. `secTf` timeframe toggle, container resize).

## [1.18.1] — 2026-06-30

> **Discoverable on the open web + Pulse in plain language.** Adds real per-page SEO
> metadata, a public Fear & Greed page search engines and social cards can surface,
> and a proper share image — so links to Ticker Tracker render and rank — and makes
> the Pulse dial self-explanatory with a "What is Pulse?" explainer.

### Added

- **Per-page meta injection** (`backend/app.py`): the Flask SPA shell now rewrites
  `<title>`, meta description, canonical, and Open Graph / Twitter tags per route
  for `/` (home), `/dashboard`, `/market`, and `/crypto` — no Node SSR introduced.
- **Public `/crypto/fear-and-greed` page** (`frontend/src/views/FearAndGreed.tsx`,
  `backend/app.py`): a standalone, indexable page showing the live crypto Fear &
  Greed reading with `Dataset` JSON-LD and honest alternative.me attribution; the
  page title carries the live value (e.g. *"72 (Greed)"*).
- **1200×630 Open Graph share card** (`frontend/public/brand/og-card.png`): a real
  rasterized share image (was a 512px square icon); `twitter:card` upgraded to
  `summary_large_image`.
- Site-wide `WebSite` + `Organization` JSON-LD; `robots.txt` now disallows `/api/`;
  `sitemap.xml` covers the public routes.
- **"What is Pulse?" explainer modal** (`frontend/src/components/PulseAbout.tsx`):
  an ⓘ info chip on the dial opens an accessible dialog (`role="dialog"`,
  `aria-modal`, Escape/backdrop close, focus returns to the chip) describing the
  five signals and their weights (momentum 22% · trend 22% · analyst 20% ·
  52-week positioning 18% · news sentiment 18%), how missing signals are omitted
  and reweighted, and the not-investment-advice disclaimer.

### Changed

- **Plain-language Pulse dial caption** (`frontend/src/components/PulseDial.tsx`,
  `frontend/src/lib/pulse.ts`): the compact dial now shows a plain caption —
  `signals quiet / mixed / rising / strong` — instead of the internal band word
  (`Cooling / Neutral / Building / Hot`), which read like a loading state and
  never named *what* was building. The band identity is unchanged: it still
  drives the arc color, the `Why Pulse` breakdown, and the meter's `aria-label`
  (which now announces both, e.g. *"Pulse 57 of 100, Building — signals rising"*).

### Added

- **"What is Pulse?" explainer modal** (`frontend/src/components/PulseAbout.tsx`):
  an ⓘ info chip on the dial opens an accessible dialog (`role="dialog"`,
  `aria-modal`, Escape/backdrop close, focus returns to the chip) describing the
  five signals and their weights (momentum 22% · trend 22% · analyst 20% ·
  52-week positioning 18% · news sentiment 18%), how missing signals are omitted
  and reweighted, and the not-investment-advice disclaimer.
### Removed

- **`/earnings` SEO surface**: removed the `/earnings` entry from per-page meta and
  the sitemap. The standalone earnings page was intentionally retired (its data now
  lives in the per-stock Due Diligence card), so advertising a crawlable URL that
  redirects to `/dashboard` was incorrect.

## [1.18.0] — 2026-06-29

> **Market Map follow-ups.** Sharpens the interactive map from v1.17.0 with an exchange
> filter, crypto drill-down, and honest tooltips.

### Added

- **Exchange filter** on the Market Map (Stocks): filter the map to `NASDAQ` or `NYSE`
  alongside the sector chips. Listing venue is sourced from a verified, stable per-symbol
  fact (`hmExchange` in `frontend/src/data/market.ts`) — not fabricated index membership,
  which churns and is deliberately not modelled.
- **Crypto-tile drill-down**: clicking a tile in the Crypto universe opens the Crypto view
  (the honest destination until a per-coin page exists).
- **`data-testid`s** on the map controls and treemap tiles, so e2e tests use stable
  locators instead of structural ones. New e2e coverage for the exchange filter and crypto
  drill-down (full Playwright suite: 18 passing).

### Changed

- **Map tooltip never shows a seed price** (extends the v1.17.1 accurate-numbers rule):
  the hover tooltip now subscribes to live quotes and omits the price until a real quote
  has loaded, rather than falling back to the `UNIVERSE` seed value.

## [1.17.2] — 2026-06-30

> **Discoverable on the open web.** Adds real per-page SEO metadata, a public
> Fear & Greed page search engines and social cards can surface, and a proper
> share image — so links to Ticker Tracker render and rank.

### Added

- **Per-page meta injection** (`backend/app.py`): the Flask SPA shell now rewrites
  `<title>`, meta description, canonical, and Open Graph / Twitter tags per route
  for `/` (home), `/dashboard`, `/market`, `/crypto`, and `/earnings` — no Node SSR
  introduced.
- **Public `/crypto/fear-and-greed` page** (`frontend/src/views/FearAndGreed.tsx`,
  `backend/app.py`): a standalone, indexable page showing the live crypto Fear &
  Greed reading with `Dataset` JSON-LD and honest alternative.me attribution; the
  page title carries the live value (e.g. *"72 (Greed)"*).
- **1200×630 Open Graph share card** (`frontend/public/brand/og-card.png`): a real
  rasterized share image (was a 512px square icon); `twitter:card` upgraded to
  `summary_large_image`.
- Site-wide `WebSite` + `Organization` JSON-LD; `robots.txt` now disallows `/api/`;
  `sitemap.xml` covers the public routes.

### Removed

- **`/earnings` SEO surface**: removed the `/earnings` entry from per-page meta and
  the sitemap. The standalone earnings page was intentionally retired (its data now
  lives in the per-stock Due Diligence card), so advertising a crawlable URL that
  redirects to `/dashboard` was incorrect.

## [1.17.1] — 2026-06-29

> **Accurate numbers only — no placeholder data.** The UI no longer renders fabricated
> seed values while real data loads. Previously, every price/change fell back to a hardcoded
> `UNIVERSE` seed (e.g. NVDA $131.26), fundamentals fell back to seed cap/PE strings, charts
> drew fully synthetic candles, and the crypto Fear & Greed gauge flashed a templated
> `50 / Neutral` before the real reading (e.g. 12) arrived. Now anything still in flight shows
> a shimmer **skeleton**, so a number on screen is always genuine.

### Changed

- **Live-only store selectors** — `price()`/`chg()` no longer fall back to `UNIVERSE` seed
  prices; they return `0` for math safety and expose a new `hasQuote(sym)` predicate that
  display sites gate on.
- **Skeleton loading states** — new `<Skeleton>` shimmer component replaces placeholder values
  across Crypto (Fear & Greed, total cap, BTC dominance), Watchlist, At-a-Glance (overview +
  deep-dive), Screener, Key Statistics, Stock Header, Movers Ribbon, Holdings, Alerts,
  Manage Watchlists, and Due Diligence (analyst price-target band).
- **Charts render real history only** — `StockChart` and `Sparkline` show a skeleton until
  `/api/history` data loads instead of drawing synthetic seed candles; the synthetic series
  generators in `data/series.ts` were removed.

### Notes

- The **Market/Map/Sectors** views (`data/market.ts`) and the **Strategy** cockpit remain
  illustrative — they have no real-data backend, so they're a separate product decision (build
  an endpoint or label as illustrative) rather than a load-window fix.

## [1.17.0] — 2026-06-29

> **The Market Map becomes explorable.** Turns the static market heatmap into an
> interactive drill-down: click into any stock, hover for detail, and focus the
> map on the market you care about.

### Added

- **Interactive Market Map** (`frontend/src/views/MarketViews.tsx`,
  `frontend/src/charts/Treemap.tsx`):
  - **Click-to-drill-down** — clicking a stock tile opens that ticker's full
    Dashboard page (chart, key stats, news, due-diligence) via the existing
    `/ticker/<SYM>` route.
  - **Hover tooltips** — hovering any tile shows symbol · name · price · daily
    change, with the active tile outlined, so the map reads as interactive.
  - **"Pick your market" picker** — a `Stocks` / `Crypto` universe toggle plus a
    horizontally scrollable row of sector chips (`All sectors` + the 11 real
    sectors). Selecting a sector redraws the map to just those tickers, making
    them large and legible instead of crammed into one blob.
  - Crypto tiles use the live CoinGecko feed and show tooltips; drill-down stays
    stocks-only (no `/ticker` route for coins). No fabricated index membership —
    only the two real datasets the app already tracks.

## [1.16.0] — 2026-06-28

> **Moat: the Signal Intelligence layer.** Introduces **Pulse** — a transparent, explainable
> composite score — plus a durable first-party signal history and smart multi-signal alerts.
> Built on a worktree branch (`experimental/signal-intelligence`); honest by construction
> (every signal maps to real data, none implies advice/prediction). Strategy:
> `docs/strategy/2026-06-28-moat-signal-intelligence.md`.

### Added

- **Technical indicators service (F1)** — `backend/services/indicators.py`: pure, deterministic
  RSI(14), MACD(12/26/9), Bollinger %B, SMA50/200 trend, 52-week range position, and volume ratio
  over OHLC history. 21 hand-computed unit tests.
- **Pulse composite score (F2)** — `backend/services/pulse.py` + `GET /api/pulse/<SYM>`. A 0-100
  score blending momentum, trend, 52-week positioning, analyst consensus/target, and
  news-headline sentiment with **published weights**. Honest by construction: every component
  exposes its raw value + weight + contribution; a missing signal is **omitted and the weights
  renormalized** (never zero-filled, which would falsely read bearish); sentiment is labeled
  headline-based; output carries a not-advice disclaimer. Frontend **PulseDial** (`role="meter"`,
  meaning carried by band word + numeral not color alone, no-red ramp) on the stock header and a
  **PulseWhy "see the math"** breakdown panel.
- **Signal history (F3)** — `signal_snapshots` table (Alembic `ff01`), `services/signal_history.py`,
  the `snapshot-signals` cron command, and `GET /api/pulse/<SYM>/history`. A daily, idempotent
  per-symbol Pulse snapshot — the durable first-party time-series competitors cannot backfill.
  Frontend **PulseTrend** sparkline with an honest "accruing" empty state and a "shifted to
  <band> N days ago" annotation.
- **Smart / divergence alerts (F4)** — `services/signal_alerts.py` + `GET /api/pulse/<SYM>/signals`.
  Named, explainable multi-signal conditions: near-analyst-target, overbought+bearish,
  oversold+bullish, Pulse band change, and price/sentiment divergence — each states the readings
  behind it. Frontend **SignalChips** in the Why panel. (Email fan-out via the alerts cron is a
  deliberate follow-up.)
- **Brand, marketing & design deliverables** — brand guide + OG-card spec + Pulse-dial token
  mapping (`docs/brand/`), honest positioning & copy kit with a claim→shipped-behavior table
  (`docs/marketing/positioning-and-copy.md`), an SEO program for real-data-backed `/signals` pages
  (`docs/marketing/seo-program.md`), and an HCI/UX interaction + a11y spec
  (`docs/design/hci-signal-layer.md`). New brand SVG assets under `frontend/public/brand/`.
- **Pulse brand wired into the live app** — honest Pulse-forward `index.html` meta
  (title/description/OG/Twitter), a 1200×630 OG share-card source
  (`frontend/public/brand/og-card.svg`), and a "Signal, not noise." footer sign-off.

### Notes

- Tests: backend 257 passing, frontend 87 passing (after integrating main); tsc clean; build green.
- No changes to billing enforcement; `BILLING_ENABLED` remains as-is.
- Follow-up: rasterize `og-card.svg` to PNG for `og:image` (Twitter/X won't render SVG OG).

## [1.15.1] — 2026-06-28

### Added

- **Real brand logos (Finnhub).** New `GET /api/logos?syms=…` endpoint returns
  each company's official logo URL from Finnhub's `profile2` (cached a week,
  fetched concurrently). The store loads logos for everything currently visible
  and the `Logo` component prefers them, so tiles show the *actual* brand mark
  (e.g. the red Coca-Cola logo for `KO`, which a favicon could only render as a
  dark box). Logos degrade gracefully on load failure: **Finnhub brand logo →
  Google favicon (by domain) → colored monogram.**

### Fixed

- **Stock logos: wrong or missing icons.** Logos were guessed from the ticker
  symbol (`<symbol>.com`), so e.g. `WMT` resolved to `wmt.com` (an unrelated
  company's logo) and `KO` to `ko.com` (a generic placeholder the favicon CDN
  returns with HTTP 200, defeating the image-error fallback). The `Logo`
  component now resolves a domain from a curated map plus the company website
  surfaced from fundamentals (new `website` field on the fundamentals API),
  **never guesses `<symbol>.com`** (unknown tickers cleanly show the colored
  monogram instead of a wrong logo), and fetches icons from Google's favicon
  service (colored/higher-res, broader coverage than DuckDuckGo). The curated
  domain map was expanded to cover common large-caps for the watchlist/movers
  tiles.
- **Market data no longer silently degrades to wrong mock data.** Yahoo's
  unauthenticated endpoints rate-limit (HTTP 429) a single server IP under load;
  previously history and fundamentals fell straight through to fabricated mock on
  any failure (e.g. NVDA shown as sector *Financials* / industry *Banks*, fake
  price charts). Now:
  - **Fundamentals:** Yahoo → Finnhub (free `profile2`+`metric`, real) → mock only
    as a last resort, so a cold cache during a Yahoo 429 still returns real data.
  - **History:** retry-with-backoff on 429, plus stale-while-error (serve the last
    good cached bars instead of fabricated mock), with an honest `stale` flag.

### Verification

- Added end-to-end billing data-flow + HTTP enforcement tests (subscription
  lifecycle, idempotency, Pro unlock, 402 contract).

## [1.15.0] — 2026-06-28

### Added

- **Multiple watchlists** — Pro users can create, rename, reorder (drag-and-drop),
  and delete unlimited watchlists; free users are gated at one list with an upgrade
  nudge. Tickers can be dragged between lists. The last remaining list cannot be
  deleted. (Builds on, and defers premium status to, the Stripe billing feature.)
- **Per-list sharing** — each watchlist has its own shareable `/s/<token>` link;
  the shared view shows the list's name (falling back to "{owner}'s Watchlist")
  with an "by {owner}" subline.
- **Branded PNG export** — the ⋯ list menu offers "Download image", which
  snapshots a styled ShareCard (list name, tickers with prices and % change, QR
  code, and the Ticker Tracker logo) as a 2× PNG.
- **Free / Pro gating** — `free_limit` (15-ticker cap) and `premium_required`
  (multiple-list gate) surface as a dismissible banner with an Upgrade button
  (`#pricing`). Premium status defers to the shipped Stripe billing
  (`billing.is_pro`); enforcement is active only when `BILLING_ENABLED`.
- **Crypto watchlist** — star any coin to track it; a "My Coins" section shows
  live price and 24 h change for all starred coins. Search any coin via CoinGecko
  to add coins beyond the top-25 default list.
- **Expandable Crypto Map** — choose top 25, 50, or 100 coins by market cap via
  a selector above the treemap; watchlisted coins are highlighted on the map.
- **Crypto price-target alerts** — set a target price on a crypto coin and get
  the same branded HTML email alert as stocks; sub-$1 coins display with extra
  decimal precision.

## [1.14.0] — 2026-06-27

### Added

- **Real Stripe-backed Pro subscriptions (freemium).** Public market browsing
  stays free; paid value is saved-personalization scale plus automation.
  - Free vs Pro limits: watchlist 15/250, active alerts 3/100, saved screeners
    1/25, compare 2/10, price-hit alert emails Pro-only, weekly digest Pro-only.
  - Pricing: **$7/mo** or **$59/yr** (annual is the primary upgrade CTA).
  - New `billing_subscriptions` + `stripe_events` tables (Alembic `ee01_billing`).
  - `services/billing.py`: plan limits, billing state/usage, Stripe Checkout +
    Customer Portal sessions, and idempotent webhook sync.
  - Routes: `GET /api/billing`, `POST /api/billing/checkout`,
    `POST /api/billing/portal`, `POST /api/stripe/webhook`.
  - Server-side limit enforcement returns HTTP `402 {error:"limit_exceeded",…}`
    on watchlist/alerts/screens adds and on enabling the weekly digest.
  - Settings **Plan & Billing** card (usage rows + Upgrade/Manage CTAs), a
    reusable upgrade prompt, usage indicators on Manage Watchlist and Screener,
    and a Pro-locked weekly-digest toggle.
- New env vars: `BILLING_ENABLED`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
  `STRIPE_PRO_MONTHLY_PRICE_ID`, `STRIPE_PRO_ANNUAL_PRICE_ID`. Setup guide:
  `docs/ops/stripe-billing-setup.md`.
- **Real per-page URLs (routing).** Every view now has its own URL —
  `/dashboard`, `/at-a-glance`, `/market`, `/crypto`, `/earnings`, `/screener`,
  `/watchlist`, `/settings`, etc. — and each ticker has a page at
  `/ticker/<SYMBOL>` (e.g. `/ticker/NVDA`). Pages are bookmarkable and
  shareable, the browser **back/forward buttons work**, alert emails deep-link
  straight to the ticker, and the sitemap lists the public routes for SEO.

### Changed

- **Earnings moved onto the stock card** — the per-stock Due Diligence panel now
  shows the *real* next earnings date, time (before open / after close), and
  forward EPS estimate from Finnhub, replacing the previous placeholder values.
  The standalone Earnings calendar page (and its `g e` shortcut) was removed —
  earnings now live where you research a ticker, with an honest "no upcoming
  report" state when nothing is scheduled in the next 30 days.
- **Earnings calendar diagnostics** — `get_earnings` now logs (INFO) how many of
  the requested watchlist symbols have an upcoming report in the 30-day window
  and names those that don't, so a sparse-looking calendar can be explained from
  the logs. A symbol with no scheduled report is informational, not an error —
  most "missing" tickers simply have nothing to report in the next 30 days
  (and crypto/most non-US tickers have no earnings events at all).

### Removed

- **Screener page pulled from prod nav** — it filtered a hardcoded 18-ticker
  `UNIVERSE` rather than the real market, so it couldn't discover new stocks;
  the "+ Compare" control toggled state but rendered no comparison panel; and
  "diving deep" just navigated to the existing Dashboard. Same
  "promising functionality that isn't built" problem that pulled Strategy and
  the Connect-account button. Removed from the nav and view router; source kept
  at `frontend/src/views/Screener.tsx` and the feature is parked on `ROADMAP.md`
  with what a genuine market-wide screener would require.

### Notes

- **Launch gate:** `BILLING_ENABLED` defaults to false; while false, plan limits
  are not enforced (app behaves as pre-launch). Do not enable live billing in
  production until market-data provider commercial-use rights are confirmed.

## [1.13.1] — 2026-06-27

### Changed

- **Removed the "⊕ Connect account" header button** (desktop and mobile menu) —
  broker/account connection is still prospective, so the entry point was pulled
  to avoid promising functionality that isn't built. The conditional "Portfolio"
  chip still renders for already-connected accounts. Idea tracked in `ROADMAP.md`.

### Added

- **`ROADMAP.md`** — a parking lot for prospective/deferred ideas so they aren't
  lost when pulled out of the shipping product.

## [1.13.0] — 2026-06-27

### Added

- **Branded, colorful HTML emails** — alerts, weekly digest, signup verification,
  and password reset now use a shared template with the Ticker Tracker logo mark,
  brand colors, a big price card (alerts) / per-ticker table (digest), and a
  footer with the © Ticker Tracker™ trademark and disclaimer. All wrapped in a
  proper UTF-8 document so characters render correctly in every mail client.
- **Price-target alerts** — you now get an email when a watchlist ticker reaches
  the **price target** you set on its card (previously only the separately-armed
  alert price triggered). Either a target or an armed alert will notify you.

## [1.12.0] — 2026-06-27

### Added

- **Site footer** with © Ticker Tracker™, a "not financial advice" note, and
  **Help** (FAQ) and **Contact** (support@tickertracker.info) modals.

## [1.11.1] — 2026-06-27

### Fixed (visual QA)

- **News panel** no longer stuck on "Loading news…": per-symbol news now falls
  back to market headlines when Finnhub returns none for a ticker, and an empty
  result shows "No recent news" instead of a perpetual spinner.
- **Header wordmark** no longer overlaps the nav on narrower desktop widths.
- **Light mode** page background now follows the theme (no dark edge).

## [1.11.0] — 2026-06-27

### Added

- **Keyboard shortcuts** — `/` to search, `g` then a letter to navigate
  (d/w/s/e/c/m), `?` for a shortcuts help overlay (Esc closes). Shortcuts are
  ignored while typing in inputs.

### Fixed

- Resolved a React rules-of-hooks ordering issue in the app root (shared-watchlist
  early return now runs after all hooks).

## [1.10.0] — 2026-06-27

### Added

- **One-click unsubscribe** in weekly digest emails (stable per-user link).
- **Per-card price sparklines** on the watchlist (1-month trend).
- **SEO / social sharing:** OpenGraph + Twitter Card meta, `robots.txt`, and
  `sitemap.xml` (share previews now show the brand icon + description).

## [1.9.0] — 2026-06-27

### Changed

- **Full light theme:** every component now reads theme-reactive CSS variables,
  so the light/dark toggle restyles the entire UI (previously only partial). Dark
  remains the default and is visually unchanged. (Known minor: the page body edge
  behind the app stays dark in light mode — tracked for a follow-up.)

## [1.8.0] — 2026-06-27

### Changed

- **Reliability & polish:** friendly empty/error states across all data views
  (Holdings, Alerts, Screener, Crypto, At-a-Glance) so panels never render blank;
  accessibility labels (aria-label) on icon-only buttons and alert/target inputs.

### Fixed

- Modernized deprecated SQLAlchemy `Query.get()` calls (0 deprecation warnings).

### Tests / Docs

- Backend test coverage raised to 136 (quotes mock-fallback, search cache,
  ratings consensus thresholds). README refreshed to document auth, alerts/
  digest, sharing, themes, earnings, and mobile.

## [1.7.0] — 2026-06-27

### Added

- **Earnings calendar** — a new Earnings view showing upcoming earnings dates
  (next 30 days) for your watchlist symbols, via Finnhub (cached 6h).
- **Saved screener filters** — name and save a Screener configuration, then
  re-apply or delete saved screens (per-account, requires sign-in).
- **Watchlist sentiment summary** — an aggregate "watchlist mood" chip
  (Bullish/Bearish/Neutral) derived from recent news sentiment across your list.

## [1.6.0] — 2026-06-27

### Added

- **Light/dark theme toggle** (persisted) via theme-aware design tokens; dark
  remains the default and is unchanged. (Light mode is currently partial — a
  full per-component var() migration is tracked as follow-up.)
- **Onboarding starter watchlists** (Big Tech / AI / Crypto Majors / Dividend)
  shown when a signed-in user's watchlist is empty — one click to seed it.
- **Shareable read-only watchlist links** — generate a `/s/<token>` URL that
  shows your list (symbols + live prices only; no targets/alerts/PII) to anyone.
- **CSV / text file import** in Manage Watchlist (reuses the bulk-add parser).

## [1.5.0] — 2026-06-27

### Added

- **Email price alerts** (arm in Manage Watchlist, delivery via Railway cron
  every 5 minutes via Resend) with HIT detection and last-fired tracking.
- **Weekly watchlist digest** (opt-in, Mondays at 13:00 UTC) summarizing active
  positions, price movements, and alert activity via Railway cron.

### Fixed

- **News links now open real articles** — external URLs are validated for
  http/https protocol, and the browser's view navigates to the article instead
  of remaining in the app (BUG-018).
- **"As of" timestamps on quotes and Fear & Greed** so users know how stale live
  data is (BUG-013, BUG-017).
- **Compare section empty-state sign-in prompt** so anonymous users are prompted
  to sign in instead of seeing a perpetual "No data" card (BUG-011).

## [1.4.2] — 2026-06-26

### Added

- **Brand "TT" app icon** — the two-T logo mark (green up-T / red down-T on the
  dark card) is now the browser favicon (SVG + 16/32 PNG), the iOS "Add to Home
  Screen" icon (180px apple-touch-icon), and the Android/PWA install icon
  (192/512 maskable) via a new web manifest. Replaces the default Vite favicon.

## [1.4.1] — 2026-06-26

### Security

- **Rate-limited the public market endpoints** (M-1): an in-process IP-keyed
  sliding window (120 req/60s) on `/api/quotes|history|fundamentals|news|ratings|
  crypto|fng|search` prevents anonymous callers from rotating symbols to burn the
  upstream provider quota. Returns 429 + Retry-After when exceeded.
- **Explicit field allowlists on settings/watchlist PATCH** (M-2): replaced
  `**body` mass-assignment with per-endpoint allowlists so only intended fields
  are client-writable.

## [1.4.0] — 2026-06-26

### Added

- **Mobile-responsive layout** (fixes QA blocker on phones). At ≤768px the header
  collapses to a compact bar with a hamburger nav + search; the Dashboard stacks
  (collapsible watchlist on top, full-width content below); wide tables scroll
  inside their card; global `overflow-x:hidden` prevents full-page horizontal
  scroll. Desktop layout is unchanged. New `useIsMobile()` hook + responsive
  padding tokens.

## [1.3.1] — 2026-06-26

### Fixed (QA report)

- **Prev Close was showing the day's Open** — the quote now carries a real
  `prev_close` (Finnhub `pc` / Yahoo previousClose) and Key Statistics uses it.
- **Key Statistics intraday rows** (Open/Prev Close/High/Low) and **Volume** now
  render real values (or "—" when a provider omits volume) instead of a stuck "…".
- **"Sign in" now opens the Login form** (was opening Sign Up). `openAuth` takes
  an explicit intent; auth CTAs pass login/signup deliberately.
- Page title is now "Ticker Tracker — …" (was the default "frontend") + meta
  description for SEO/sharing.
- Password fields have proper `autocomplete` attributes (current-password /
  new-password) for password managers; removes console warnings.

## [1.3.0] — 2026-06-26

### Added

- **Dedicated "Manage Watchlist" screen** (click ⤢ Manage in the sidebar): a
  full-screen editable list with inline target editing, remove, and a
  **comma/space/newline-separated bulk add** box to add many tickers at once.
  Requires an account (prompts sign-in for anonymous users).

### Changed

- **Decluttered watchlist cards:** removed the per-card target progress bars
  (the wall of green); targets now show as a compact one-line "Target $X · Y% to
  go" with a "✓ reached" highlight.

### Fixed

- **At-a-Glance volume** column showed market-cap mislabeled as volume; now shows
  real share volume (or — when unavailable).
- **Screener** showed stale seed market-cap/P/E; it now loads live quotes and
  real fundamentals for the visible rows.

## [1.2.1] — 2026-06-26

### Fixed

- **Anonymous watchlist now shows LIVE prices** (was stale seed values like PLTR
  $28 vs real $112). The demo watchlist, movers ribbon, and At-a-Glance now use
  the effective symbol list (demo list when logged out) and poll live quotes.
- **At-a-Glance no longer empty** for anonymous users ("0 tickers" → full table);
  movers ribbon no longer stuck on "No movers".
- **"Connect account" no longer freezes the app** — for anonymous users it opens
  the sign-in modal instead of routing to a Settings page that couldn't load.
- Settings shows a sign-in prompt for anonymous users instead of a perpetual
  "Loading…" spinner.

## [1.2.0] — 2026-06-26

### Fixed

- **Accurate, reliable quotes:** quote fetching switched to Finnhub (primary)
  with concurrent fetching and Yahoo/mock fallback. The full watchlist now loads
  in ~2.5s instead of failing on Yahoo rate-limits (429), which had caused the UI
  to silently show stale hardcoded seed prices (e.g. AAPL $214 vs real $283).
- **Search any ticker:** the header search now queries a live market-wide symbol
  search (`/api/search`, Finnhub) instead of filtering a hardcoded ~100-stock
  universe — so tickers like Kraken Robotics or RKLB are now findable.

### Security

- Added baseline HTTP security headers (CSP with `frame-ancestors 'none'`,
  X-Frame-Options, X-Content-Type-Options nosniff, Referrer-Policy, and HSTS on
  https) to mitigate clickjacking and MIME-sniffing.

## [1.1.2] — 2026-06-26

### Fixed

- **Production auth schema drift:** the pre-auth Postgres database was missing the
  `password_hash`/`email_verified` columns and auth tables (SQLAlchemy
  `create_all` never ALTERs existing tables), so auth endpoints returned 500.
  `init_db()` now detects a stale pre-auth `users` table and rebuilds the
  user/personalization tables to the current schema on boot (idempotent; safe at
  launch with no real data). Keeps schema in sync on future deploys.

## [1.1.1] — 2026-06-26

### Security

- **Prevent password-reset poisoning:** verification/reset email links and the
  OAuth redirect are now built only from the configured `APP_BASE_URL`; `_base()`
  raises if it's unset and never falls back to the request `Host` header (which an
  attacker could forge to redirect reset tokens to their own domain).
- **Close rate-limit bypass:** login lockout is now keyed on the account email
  alone, so an attacker rotating a spoofed `X-Forwarded-For` header can no longer
  multiply their attempt budget against a targeted account (the client IP is
  still recorded for forensics).

## [1.1.0] — 2026-06-26

### Added

- **Multi-user authentication**: email + password signup with email verification
  (via Resend), Google OAuth (Authlib), and password reset via single-use
  time-limited tokens.
- Passwords hashed with argon2; sessions via HTTP-only cookie (Flask-Login).
- Login rate limiting: 5 failed attempts per 15-minute window triggers a lockout.
- Per-user data scoping: watchlist (including price targets and alerts),
  holdings, and settings are now isolated per account and require login;
  every query is filtered by the authenticated user's id.
- Freemium moat: anonymous users get a read-only demo watchlist and are prompted
  to sign up when they attempt personalization actions.
- New required env vars: `SECRET_KEY`, `APP_BASE_URL`; optional (feature-gated):
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `MAIL_FROM`.
  See `.env.example` and the Authentication section of `README.md` for setup
  instructions.

## [1.0.7] — 2026-06-26

### Fixed

- **Production startup crash (healthcheck failure):** SQLAlchemy was defaulting
  the `postgresql://` URL to the psycopg2 driver, which isn't installed (we use
  psycopg v3) — `create_engine` crashed at import, so gunicorn never bound the
  port and Railway's healthcheck failed. Normalize Railway's URL to
  `postgresql+psycopg://`.
- **Startup resilience:** `init_db()` is now wrapped so a transient DB issue at
  boot logs and continues instead of killing the web process; Postgres engine
  uses a 10s connect timeout, `pool_pre_ping`, and connection recycling.
- Verified locally: with an unreachable database the app still boots and
  `/api/health` returns 200.

## [1.0.5] — 2026-06-26

### Changed

- **Switch Railway build from Nixpacks to a multi-stage Dockerfile** for a
  robust, reproducible production build. Node 22 stage builds the frontend
  (installing from `package.json` to sidestep npm's optional-dependency bug
  npm/cli#4828 that skipped Vite 8 / rolldown's Linux native binary); Python
  3.11 stage installs deps and runs gunicorn serving the built SPA + API.
  Verified the lockfile-free frontend build locally before deploying. Removes
  `nixpacks.toml`; adds `Dockerfile` + `.dockerignore`.

## [1.0.3] — 2026-06-26

### Fixed

- Railway build: regenerate `package-lock.json` so it pins every platform's
  optional native binaries (rolldown / rollup `linux-x64-gnu`), then install via
  reproducible `npm ci --include=optional`. Fixes the
  `Cannot find module '../rolldown-binding.linux-x64-gnu.node'` build crash
  without sacrificing supply-chain reproducibility (no lockfile deletion).

## [1.0.2] — 2026-06-26

### Fixed

- Railway build: bump Nixpacks Node to 22 (vite@8 requires ^20.19 || >=22.12)
  and use `npm install` instead of `npm ci` so the Windows-generated lockfile —
  which omits Linux-only optional deps (`@rollup/rollup-linux-*`, `@emnapi/*`) —
  doesn't fail the strict clean-install on Railway's Linux builder.

## [1.0.1] — 2026-06-26

### Fixed

- Selecting a symbol now fetches its quote immediately instead of waiting for
  the next 60s poll, so Key Statistics (Open/Day High/Low, etc.) populate right
  away instead of briefly showing placeholders.
- Key Statistics shows a loading ellipsis (`…`) while quote/fundamentals are in
  flight, rather than a bare em-dash that read as "no data".
- Analyst Ratings no longer fabricates "1 analysts / Hold" before data loads — it
  shows a loading state, then the true analyst count and consensus.

## [1.0.0] — 2026-06-26

### Added

- **Single-service deploy**: Flask serves the built frontend (`frontend/dist`)
  plus the `/api/*` endpoints from one process, with an SPA catch-all so client
  navigation survives hard refresh.
- **Railway/Nixpacks config**: `nixpacks.toml` (Node + Python build → vite build
  → gunicorn), root `requirements.txt` (+ gunicorn), `Procfile`, `railway.json`
  with `/api/health` healthcheck, and `.env.example`.
- Production `README.md` documenting architecture, local dev, data sources, and
  Railway deployment. Original prototype handoff preserved in
  `docs/PROTOTYPE_HANDOFF.md`.

### Notes

- **1.0.0** marks the prototype fully operational: the high-fidelity UI recreated
  pixel-faithfully in React, backed by real market data (yfinance/yahooquery,
  CoinGecko, alternative.me, Finnhub) with deterministic mock fallback,
  Postgres-ready persistence, and one-command Railway deploy.

## [0.6.0] — 2026-06-26

### Added

- **All remaining views** ported pixel-faithfully and wired to the store/API:
  - Settings (profile, brokerage connect/disconnect, notification & privacy
    toggles) → `/api/settings`.
  - Alerts (active price alerts with HIT detection, remove).
  - Holdings (summary cards, allocation donut, positions table, balance masking)
    → `/api/holdings`.
  - At-a-Glance + Deep Dive (sortable watchlist table; fundamentals sub-toggle).
  - Crypto (real CoinGecko stats, live Fear & Greed, Crypto Map treemap, coins
    table) → `/api/crypto` + `/api/fng`.
  - Market / Map / Sectors (index cards, sector bars, full-market treemap,
    sector performance matrix + ranked bars) with sub-nav.
  - Screener (filter the universe by sector/performance/cap, + Compare).
  - Strategy (KPI banner, equity curve vs benchmark, risk panels, positions).
- Reusable `Treemap`, `Donut`, `EquityCurve`, `Toggle` components.

## [0.5.0] — 2026-06-26

### Added

- **Dashboard hero view (complete)**, pixel-identical to the prototype and wired
  to live backend data:
  - Header chrome: logo mark, view nav, LIVE wordmark, search popover,
    connect/portfolio chip, avatar.
  - Watchlist sidebar: group tabs, sort cycle, draggable cards with live
    price/%/sparkline and target-progress bars, add-ticker form.
  - Movers ribbon (gainers/losers) and stock header (track toggle, live price,
    editable price target).
  - Interactive SVG chart: candles/line/area + volume, axis labels, last-price
    tag, crosshair + OHLC tooltip, drag-to-zoom, and compare (normalized %).
  - Key Statistics grid, News card (per-symbol/market + sentiment), and
    Due-Diligence (analyst ratings, earnings & events, about).
- Reusable `Logo`, `Sparkline`, and `StockChart` chart components.

### Fixed

- Guard first-run watchlist seeding against React StrictMode double-invocation
  (no more duplicate watchlist rows).

### Security

- News links validate the URL protocol (http/https only) before use as an
  anchor href, blocking `javascript:`/`data:` XSS; external links use
  `rel="noopener noreferrer"`.

## [0.4.0] — 2026-06-26

### Added

- **Frontend foundation** (React 18 + Vite + TypeScript): design tokens transcribed
  verbatim from the prototype, typed API client mirroring the backend contract,
  default ticker universe + deterministic seeded-series fallback, and a Zustand
  store replacing the prototype's `Component` class. Dev server proxies `/api`
  to Flask; production build emits to `dist/`.

## [0.3.0] — 2026-06-26

### Added

- **Finnhub integration**: `/api/news` (per-symbol + market, with sentiment pills)
  and `/api/ratings/<sym>` (consensus, buy→sell distribution, 12-mo price-target
  range). Real data when `FINNHUB_API_KEY` is set; deterministic mock otherwise.

## [0.2.0] — 2026-06-25

### Added

- **Persistence layer**: SQLAlchemy models (users, watchlist, holdings, alert log,
  settings, custom symbols) with a singleton seed user, multi-user-ready schema.
- Watchlist / settings / holdings CRUD endpoints.
- Alembic migrations (Postgres in prod via `DATABASE_URL`, SQLite for dev/tests).

## [0.1.0] — 2026-06-25

### Added

- **Backend foundation** (Flask): provider-abstracted real-data API for quotes,
  OHLC history, fundamentals, crypto, and Fear & Greed via yfinance/yahooquery,
  CoinGecko, and alternative.me. Per-source TTL cache and per-field fallback to a
  deterministic seeded mock so the API never fails on provider outage.
- Market-status detection (ported from the original lightweight app).

### Security

- Bounded LRU cache (`MAX_ENTRIES`) and request input validation (symbol regex,
  timeframe whitelist, per-request symbol cap) to prevent unbounded-cache DoS.
