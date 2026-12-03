import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { PriceAlertSettings } from '../api/types'
import type { usePushSubscription } from '../hooks/usePushSubscription'
import { FONT_SANS } from '../theme/tokens'
import { StatusMessage } from './StatusMessage'
import { Toggle } from './Toggle'

const sectionStyle: CSSProperties = {
  background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 16,
  padding: '16px 22px 4px', display: 'grid', gap: 0,
}
const rowStyle: CSSProperties = {
  borderTop: '1px solid var(--line)', padding: '12px 0', display: 'flex',
  alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
}
const cardHeading: CSSProperties = { margin: '0 0 10px', fontSize: '13px', color: 'var(--tx)' }
const nameStyle: CSSProperties = { fontSize: '13px', color: 'var(--tx)', fontWeight: 650 }
const detailStyle: CSSProperties = { fontSize: '12px', color: 'var(--tx2)', lineHeight: 1.45 }
const linkStyle: CSSProperties = { ...detailStyle, color: 'var(--accent)', textDecoration: 'underline' }
const buttonStyle: CSSProperties = {
  minHeight: 34, padding: '0 11px', borderRadius: 8, border: '1px solid var(--line2)',
  fontFamily: FONT_SANS, fontSize: '12px', fontWeight: 650, whiteSpace: 'nowrap', cursor: 'pointer',
  background: 'var(--bg)', color: 'var(--tx)',
}
const supportAddress = 'mailto:support@tickertracker.info'

type ChannelStatus = { label: string; detail: string; tone?: 'success' | 'warning' }

function DeliveryRow({ name, id, status, action, error }: {
  name: string
  id?: string
  status: ChannelStatus
  action?: ReactNode
  error?: boolean
}) {
  return (
    <div id={id} style={rowStyle}>
      <div style={{ display: 'grid', gap: 3, flex: '1 1 220px', minWidth: 0 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <span style={nameStyle}>{name}</span>
          {status.tone
            ? <StatusMessage tone={status.tone} style={{ ...detailStyle, fontWeight: 650 }}>{status.label}</StatusMessage>
            : <span style={{ ...detailStyle, fontWeight: 650 }}>{status.label}</span>}
        </div>
        {error
          ? <StatusMessage tone="error" announce style={detailStyle}>{status.detail}</StatusMessage>
          : <span style={detailStyle}>{status.detail}</span>}
      </div>
      {action}
    </div>
  )
}

export function NotificationDelivery({ settings, emailVerified, push }: {
  settings: PriceAlertSettings | null | undefined
  emailVerified: boolean
  push: ReturnType<typeof usePushSubscription>
}) {
  const checking = { label: 'Checking…', detail: 'Getting delivery status.' }
  const missing = { label: 'Status unavailable', detail: 'Refresh Settings to check this channel again.', tone: 'warning' as const }
  const email: ChannelStatus = !emailVerified
    ? { label: 'Verify your email', detail: 'Open the verification email for your account to use this channel.', tone: 'warning' }
    : settings == null ? (settings === undefined ? checking : missing)
    : !settings.email_available
      ? { label: 'Plan eligibility required', detail: 'Check your plan for email alerts.' }
      : settings.email_delivery_ready === false
        ? { label: 'Setup needed', detail: 'Ask Ticker Tracker support to enable delivery to your verified email.', tone: 'warning' }
        : settings.email_delivery_ready
          ? { label: 'Connected', detail: 'Choose Email on an alert to use the verified address on your account.', tone: 'success' }
          : { label: 'Email verified', detail: 'Your account can select email for alerts.' }
  const discord: ChannelStatus = settings == null ? (settings === undefined ? checking : missing)
    : settings.discord_available
      ? { label: 'Connected', detail: 'Choose Discord on an alert to use the channel linked to this account.', tone: 'success' }
      : { label: 'Setup needed', detail: 'Ask Ticker Tracker support to link a Discord channel to this account.', tone: 'warning' }
  const browser: ChannelStatus = !push.isSupported
    ? { label: 'Unavailable', detail: 'Open Ticker Tracker in a browser that supports push notifications.' }
    : push.permissionState === 'denied'
      ? { label: 'Permission blocked', detail: 'Allow notifications in your browser’s site settings, then return here.', tone: 'warning' }
      : push.isLoading ? checking
      : !push.isConfigured
        ? { label: push.error ? 'Status unavailable' : 'Setup needed', detail: push.error || 'Browser delivery is unavailable on this server.', tone: 'warning' }
        : push.isSubscribed
          ? { label: 'Connected on this device', detail: push.error || 'This browser can receive alerts that select Browser.', tone: 'success' }
          : { label: 'Enable on this device', detail: push.error || 'Allow notifications here to receive alerts in this browser.' }
  const browserCanToggle = push.isSupported && !push.isLoading &&
    (push.isConfigured || push.isSubscribed) && push.permissionState !== 'denied'

  return (
    <section id="notification-delivery" aria-labelledby="notification-delivery-title" style={sectionStyle}>
      <h2 id="notification-delivery-title" style={cardHeading}>Alert delivery</h2>
      <DeliveryRow name="Email" status={email} action={email.label === 'Setup needed'
        ? <a data-testid="email-delivery-help" href={`${supportAddress}?subject=Ticker%20Tracker%20email%20alerts`} style={linkStyle}>Contact support</a>
        : email.label === 'Plan eligibility required' && <a data-testid="email-delivery-plan" href="#plan-billing" style={linkStyle}>View plan</a>} />
      <DeliveryRow name="Discord" status={discord} action={discord.label === 'Setup needed' && (
        <a data-testid="discord-delivery-help" href={`${supportAddress}?subject=Connect%20Discord%20alerts`} style={linkStyle}>Contact support</a>
      )} />
      <DeliveryRow name="Browser" id="browser-notifications" status={browser} error={Boolean(push.error)} action={browserCanToggle && (
        <button type="button" data-testid="push-notif-toggle" onClick={() => void push.toggle()} disabled={push.busy}
          aria-label={push.isSubscribed ? 'Turn off browser notifications on this device' : 'Enable browser notifications on this device'} style={buttonStyle}>
          {push.busy ? 'Working…' : push.isSubscribed ? 'Turn off' : 'Enable'}
        </button>
      )} />
    </section>
  )
}

const easternZone = 'America/New_York'
const easternDate = new Intl.DateTimeFormat('en-US', { timeZone: easternZone, year: 'numeric', month: 'numeric', day: 'numeric' })
const easternHour = new Intl.DateTimeFormat('en-US', { timeZone: easternZone, hour: 'numeric', hourCycle: 'h23' })
const easternSchedule = new Intl.DateTimeFormat('en-US', {
  timeZone: easternZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

function nextDailySend(now: Date) {
  const local = new Map(easternDate.formatToParts(now).map(({ type, value }) => [type, Number(value)]))
  const year = local.get('year')!
  const month = local.get('month')! - 1
  const day = local.get('day')!
  const scheduleDay = (dayOfMonth: number) => {
    const utcSlot = new Date(Date.UTC(year, month, dayOfMonth, 21))
    if (Number(easternHour.format(utcSlot)) !== 17) utcSlot.setUTCHours(22)
    return utcSlot
  }
  const today = scheduleDay(day)
  return today > now ? today : scheduleDay(day + 1)
}

function nextWeeklySend(now: Date) {
  const monday = new Date(now)
  monday.setUTCDate(now.getUTCDate() + (8 - now.getUTCDay()) % 7)
  monday.setUTCHours(13, 0, 0, 0)
  if (monday <= now) monday.setUTCDate(monday.getUTCDate() + 7)
  return monday
}

export function DigestSchedules({ daily, weekly, isPro, emailVerified, onToggle, onUpgrade }: {
  daily: boolean
  weekly: boolean
  isPro: boolean
  emailVerified: boolean
  onToggle: (key: 'daily_digest' | 'news_digest', next: boolean) => void
  onUpgrade: () => void
}) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  const schedules = [
    { key: 'daily_digest', name: 'Daily market digest', on: daily, next: nextDailySend(now), cadence: 'Every day at 5:00 PM ET' },
    { key: 'news_digest', name: 'Weekly market digest', on: weekly, next: nextWeeklySend(now), cadence: 'Every Monday morning' },
  ] as const

  return (
    <section aria-labelledby="digest-schedules-title" style={sectionStyle}>
      <h2 id="digest-schedules-title" style={cardHeading}>Email digests</h2>
      {schedules.map(({ key, name, on, next, cadence }) => (
        <div key={key} style={rowStyle}>
          <div style={{ display: 'grid', gap: 3, flex: '1 1 220px', minWidth: 0 }}>
            <span style={nameStyle}>{name}</span>
            <span style={detailStyle}>
              {isPro && on && emailVerified
                ? <>Next scheduled <time dateTime={next.toISOString()}>{easternSchedule.format(next)}</time></>
                : cadence}
            </span>
          </div>
          {isPro && <div data-testid={`${key}-toggle`}><Toggle label={name} on={on} onClick={() => onToggle(key, !on)} /></div>}
        </div>
      ))}
      {isPro && !emailVerified && <p style={{ margin: '0 0 10px' }}><StatusMessage tone="warning" style={detailStyle}>Verify your email to receive digests.</StatusMessage></p>}
      {!isPro && <div style={{ ...rowStyle, justifyContent: 'flex-start' }}>
        <button type="button" onClick={onUpgrade} data-testid="digest-upgrade" style={buttonStyle}>Upgrade for digests</button>
      </div>}
    </section>
  )
}
