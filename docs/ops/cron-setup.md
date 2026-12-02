# Cron jobs (Railway) — LIVE

Scheduled services run the alert and digest jobs in the production Ticker Tracker project.

| Service | Schedule | Start command | Purpose |
|---|---|---|---|
| `cron-alerts` | `*/5 * * * *` (every 5 min) | `sh -c 'cd backend && python jobs.py check-alerts'` | Fire price alerts |
| `cron-digest` | `0 13 * * 1` (Mon 13:00 UTC) | `sh -c 'cd backend && python jobs.py weekly-digest'` | Weekly watchlist digest |
| `cron-daily-digest` | `0 21,22 * * *` | `sh -c 'cd backend && python jobs.py daily-digest'` | Daily watchlist digest at 5 p.m. Eastern |

Both build from the same GitHub repo (`leifheaney5/TickerTracker`) as the web
service, and have these variables set: `DATABASE_URL` (the internal
`postgres.railway.internal` URL), `FINNHUB_API_KEY`, `RESEND_API_KEY`,
`MAIL_FROM`, `APP_BASE_URL`.

> **Start-command nuance:** the start command must `cd backend` first, because
> `jobs.py` imports `services.*` / `db` which resolve relative to `backend/`
> (the same reason the web service runs gunicorn with `--chdir backend`). A bare
> `python backend/jobs.py` from `/app` would fail on imports.

The daily digest checks Eastern time before sending. The two UTC slots cover
daylight-saving changes, and delivery is recorded against the Eastern date.
Subscribers can turn daily and weekly emails on or off independently in Settings.

## Verified working
`cron-alerts` logged `INFO:jobs:alerts fired: 0` on its first scheduled run
(0 because no alerts are armed yet — no error). Check logs anytime:
```bash
railway logs --service cron-alerts     # (with RAILWAY_API_TOKEN set)
railway logs --service cron-digest
```

## To recreate (if ever needed)
A cron service = a normal service from the repo with a **Cron Schedule** + a
custom **Start Command** (Railway → service → Settings). It builds the Dockerfile
but the start command overrides the gunicorn CMD so it runs the job once per tick.

## Email deliverability caveat
`MAIL_FROM` is currently `onboarding@resend.dev` (Resend **sandbox**), which only
delivers to the account owner's verified address. Alerts/digests will only reach
**you** until a real sending domain is verified in Resend — see
[`launch-gates.md`](launch-gates.md).

## Live price notifications

Run one long-lived worker with `python backend/price_alert_worker.py`. It uses
the same database as the web app and the existing `check-alerts` job. Keep the
scheduled job running as a fallback. Give the worker the same `DATABASE_URL`,
`APP_BASE_URL`, `BILLING_ENABLED`, `FINNHUB_API_KEY`, `RESEND_API_KEY`, and
`MAIL_FROM` settings as the web and scheduled processes. If the web app also
uses Finnhub streaming, use separate provider keys for the two streams or
leave the web app's optional `FINNHUB_STREAM_ENABLED` off.

To enable one account's Discord destination, set
`TICKERTRACKER_DISCORD_ALERT_USER_ID` to that account's numeric ID and supply the
channel webhook as the server-side secret `DISCORD_PRICE_ALERT_WEBHOOK_URL`.
Use the same two settings in the web app, worker, and scheduled job. The account
can then enable Discord on individual targets or under Watchlist movers. Email
requires a verified address and a Pro subscription when billing is enabled.

The worker handles up to 50 distinct live stock symbols and rotates real quote
checks once a minute for fallback stock and crypto coverage. The scheduled
job rotates its own checks every five minutes. Delivery time depends on feed
coverage, provider cadence, and the number of symbols. Stock movers compare
with the previous session's close. Crypto movers use the rolling 24-hour
change and a 24-hour cooldown per direction.

Set `VAPID_PUBLIC_KEY` to the base64url-encoded uncompressed P-256 public point
on the web app, live worker, and alert cron. Supply the corresponding private
key through `VAPID_PRIVATE_KEY` on the worker and alert cron. A browser must
grant notification permission and enroll under Settings before users can
choose Browser for a target or mover rule.

Each channel stores its provider receipt independently. A failed attempt can
retry when the provider definitely rejected it and the event is still within
the 30-minute delivery window. A lost response or interrupted send is marked
`unknown` to avoid duplicates. The pinned Resend SDK has no per-request
timeout or idempotency key. A delayed email request leaves the live quote and
Discord threads free to continue.

## Database backups (manual — dashboard only)
Railway backups can't be set via CLI/API. Enable them once in the dashboard:
**Postgres service → Backups tab → enable Daily** (kept 6 days; optionally add
Weekly/Monthly). Recommended before real signups grow.
