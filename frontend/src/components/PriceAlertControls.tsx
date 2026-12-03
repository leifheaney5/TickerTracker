import { useEffect, useId, useState } from 'react'
import { ApiError, api } from '../api/client'
import type { PriceAlertSettings, TargetPriceAlert, WatchlistItem } from '../api/types'
import { alertQuote, formatAlertPrice, formatAlertTime } from '../lib/alertQuote'
import { useStore } from '../state/store'
import { FONT_SANS } from '../theme/tokens'
import { StatusMessage } from './StatusMessage'

type AlertAsset = Pick<WatchlistItem, 'symbol' | 'kind' | 'buy_target' | 'sell_target' | 'coin_name'>
type Availability = Pick<PriceAlertSettings, 'email_available' | 'email_delivery_ready' | 'discord_available' | 'push_available'>
const deliveryChannels = [['email', 'Email'], ['discord', 'Discord'], ['push', 'Browser']] as const
type Channels = Record<(typeof deliveryChannels)[number][0], boolean>

const defaultMoveThreshold = 5
const sliderMin = 0.5
const sliderMax = 25
const sliderStep = 0.5

const controlStyle = {
  minHeight: 32, padding: '0 10px', borderRadius: 8, border: '1px solid var(--line2)',
  background: 'var(--bg)', color: 'var(--tx)', fontFamily: FONT_SANS, fontSize: '12px',
}
const primaryStyle = { ...controlStyle, background: 'var(--accent)', color: 'var(--accentInk)', border: 0, fontWeight: 700 }
const textStyle = { color: 'var(--tx2)', fontSize: '12px', lineHeight: 1.5 }
const controlsRow = { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8 } as const
const labelStyle = { ...textStyle, display: 'grid', gap: 4 }

function channelReady(channel: keyof Channels, availability: Availability) {
  if (channel === 'email') return availability.email_delivery_ready ?? availability.email_available
  return Boolean(availability[`${channel}_available`])
}

function availableChannel(channels: Channels, availability: Availability) {
  return deliveryChannels.some(([key]) => channels[key] && channelReady(key, availability))
}

function ChannelChoices({ channels, availability, onChange, prefix }: {
  channels: Channels; availability: Availability; onChange: (channels: Channels) => void; prefix: string
}) {
  return (
    <fieldset aria-label="Delivery channels" style={{ ...controlsRow, ...textStyle, border: 0, margin: 0, padding: 0 }}>
      <legend style={{ marginBottom: 4, padding: 0 }}>Delivery</legend>
      {deliveryChannels.map(([key, label]) => {
        const enabled = channelReady(key, availability)
        return (
          <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" data-testid={`${prefix}-${key}`} checked={channels[key]}
              disabled={!enabled && !channels[key]} onChange={(event) => onChange({ ...channels, [key]: event.target.checked })} />
            {enabled ? label : `${label} unavailable`}
          </label>
        )
      })}
      {!availability.push_available && (
        <a href="/settings#browser-notifications" data-testid={`${prefix}-browser-settings`} style={{ color: 'var(--accent)' }}>
          Enable browser notifications
        </a>
      )}
    </fieldset>
  )
}

function saveError(error: unknown, fallback: string) {
  const data: unknown = error instanceof ApiError ? error.body : null
  if (data && typeof data === 'object' && 'data' in data) {
    const detail = data.data
    if (detail && typeof detail === 'object' && 'error' in detail && typeof detail.error === 'string') return detail.error
  }
  return fallback
}

export function WatchlistMoverControls({ pushSubscriptionActive, onAvailabilityChange }: {
  pushSubscriptionActive?: boolean
  onAvailabilityChange?: (settings: PriceAlertSettings | null) => void
} = {}) {
  const [settings, setSettings] = useState<PriceAlertSettings | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [loadError, setLoadError] = useState(false)

  useEffect(() => {
    let mounted = true
    void api.getPriceAlertSettings().then(({ data }) => {
      if (mounted) {
        setSettings(data)
        setLoadError(false)
        onAvailabilityChange?.(data)
      }
    }).catch(() => {
      if (mounted) {
        setLoadError(true)
        onAvailabilityChange?.(null)
      }
    })
    return () => { mounted = false }
  }, [loadAttempt, onAvailabilityChange, pushSubscriptionActive])

  return (
    <section id="watchlist-movers" aria-label="Watchlist movers" style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 16, padding: '16px 22px', display: 'grid', gap: 8 }}>
      <h2 style={{ margin: 0, fontSize: '13px', color: 'var(--tx)' }}>Watchlist movers</h2>
      <p style={{ ...textStyle, margin: 0 }}>Get notified when a watched stock moves from its previous close or a watched coin moves over 24 hours.</p>
      {settings ? <WatchlistMoverForm settings={settings} onSaved={(data) => { setSettings(data); onAvailabilityChange?.(data) }} /> : loadError ? (
        <div style={controlsRow}>
          <StatusMessage tone="error" announce style={textStyle}>Watchlist mover settings could not load.</StatusMessage>
          <button type="button" data-testid="mover-alert-retry" style={controlStyle} onClick={() => { setLoadError(false); setLoadAttempt(loadAttempt + 1) }}>Retry</button>
        </div>
      ) : <span style={textStyle} role="status">Loading alert settings…</span>}
    </section>
  )
}

function WatchlistMoverForm({ settings, onSaved }: {
  settings: PriceAlertSettings; onSaved: (settings: PriceAlertSettings) => void
}) {
  const rangeId = useId()
  const [enabled, setEnabled] = useState(settings.movers_threshold != null)
  const [threshold, setThreshold] = useState(String(settings.movers_threshold ?? defaultMoveThreshold))
  const [channels, setChannels] = useState<Channels>({
    email: settings.movers_email, discord: settings.movers_discord, push: settings.movers_push ?? false,
  })
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const percentage = Number(threshold)
  const hasPercentage = Number.isFinite(percentage) && percentage > 0
  const sliderValue = hasPercentage
    ? Math.max(sliderMin, Math.min(sliderMax, Math.round(percentage / sliderStep) * sliderStep))
    : defaultMoveThreshold
  const savedChannels = [settings.movers_email && 'Email', settings.movers_discord && 'Discord', settings.movers_push && 'Browser']
    .filter(Boolean).join(' + ')

  const changeEnabled = (next: boolean) => {
    if (next && !enabled && !availableChannel(channels, settings)) {
      const discord = settings.discord_available
      const push = !discord && Boolean(settings.push_available)
      setChannels({ email: !discord && !push && channelReady('email', settings), discord, push })
    }
    setEnabled(next)
    setNotice(null)
  }

  const changeThreshold = (value: string) => {
    setThreshold(value)
    changeEnabled(true)
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (enabled && !hasPercentage) {
      setNotice({ text: 'Enter a positive percentage.', error: true })
      return
    }
    if (enabled && !availableChannel(channels, settings)) {
      setNotice({ text: 'Choose an available delivery channel.', error: true })
      return
    }
    setSaving(true)
    setNotice(null)
    try {
      const { data } = await api.updatePriceAlertSettings({
        movers_threshold: enabled ? percentage : null,
        movers_email: channels.email,
        movers_discord: channels.discord,
        movers_push: channels.push,
      })
      onSaved(data)
      setNotice({ text: enabled ? 'Watchlist mover alerts saved.' : 'Watchlist mover alerts turned off.' })
    } catch (error) {
      setNotice({ text: saveError(error, 'Watchlist mover alerts could not be saved.'), error: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} noValidate style={{ display: 'grid', gap: 8 }}>
      <fieldset disabled={saving} style={{ display: 'grid', gap: 10, minWidth: 0, border: 0, margin: 0, padding: 0 }}>
        <label style={{ ...textStyle, display: 'flex', alignItems: 'center', gap: 4 }}>
          <input type="checkbox" data-testid="mover-alert-enabled" checked={enabled} onChange={(event) => changeEnabled(event.target.checked)} />
          Enable watchlist mover alerts
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 14 }}>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            <div style={{ ...textStyle, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <label htmlFor={rangeId}>Move threshold</label>
              <span data-testid="mover-alert-value" style={{ color: 'var(--tx)', fontSize: '21px', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {hasPercentage ? `${threshold}%` : '—'}
              </span>
            </div>
            <input id={rangeId} type="range" min={sliderMin} max={sliderMax} step={sliderStep} value={sliderValue}
              aria-valuetext={`${sliderValue}%`} data-testid="mover-alert-threshold"
              onChange={(event) => changeThreshold(event.target.value)}
              style={{ display: 'block', width: '100%', margin: 0, minHeight: 32, accentColor: 'var(--accent)' }} />
            <div aria-hidden="true" style={{ ...textStyle, display: 'flex', justifyContent: 'space-between' }}>
              <span>{sliderMin}%</span><span>{sliderMax}%</span>
            </div>
            <div role="group" aria-label="Common move thresholds" style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              {[5, 10].map((preset) => (
                <button key={preset} type="button" data-testid={`mover-alert-preset-${preset}`} aria-pressed={enabled && percentage === preset}
                  style={{ ...controlStyle, color: enabled && percentage === preset ? 'var(--accent)' : 'var(--tx)', minWidth: 46 }}
                  onClick={() => changeThreshold(String(preset))}>{preset}%</button>
              ))}
            </div>
          </div>
          <label style={labelStyle}>Exact percentage
            <input type="number" inputMode="decimal" step="any" data-testid="mover-alert-custom-pct" value={threshold}
              onChange={(event) => changeThreshold(event.target.value)} style={{ ...controlStyle, width: 96 }} />
          </label>
        </div>
        <div style={controlsRow}>
          {enabled && <ChannelChoices channels={channels} availability={settings} onChange={setChannels} prefix="mover-alert" />}
          <button type="submit" data-testid="mover-alert-save" style={primaryStyle}>{saving ? 'Saving…' : 'Save mover alerts'}</button>
        </div>
      </fieldset>
      {settings.movers_threshold != null && (
        <p data-testid="mover-alert-saved-summary" style={{ ...textStyle, margin: 0, borderTop: '1px solid var(--line)', paddingTop: 9 }}>
          <strong style={{ color: 'var(--tx)' }}>Saved ±{settings.movers_threshold}%</strong> · All watchlists{savedChannels && ` · ${savedChannels}`}
        </p>
      )}
      {notice && <StatusMessage tone={notice.error ? 'error' : 'success'} announce style={textStyle}>{notice.text}</StatusMessage>}
    </form>
  )
}

function assetKey(asset: Pick<AlertAsset, 'kind' | 'symbol'>) {
  return `${asset.kind}:${asset.symbol}`
}

export function TargetAlertControls({ assets, showTicker = false, initialSide, onRuleSaved }: {
  assets: AlertAsset[]
  showTicker?: boolean
  initialSide?: TargetPriceAlert['side']
  onRuleSaved?: () => void
}) {
  const [loaded, setLoaded] = useState<{ settings: PriceAlertSettings; rules: TargetPriceAlert[] } | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [selected, setSelected] = useState('')
  const [side, setSide] = useState<TargetPriceAlert['side']>(
    initialSide ?? (assets.length === 1 && assets[0].sell_target > 0 && !assets[0].buy_target ? 'sell' : 'buy'),
  )
  const distinct = [...new Map(assets.map((asset) => [assetKey(asset), asset])).values()]
  const asset = distinct.find((item) => assetKey(item) === selected) ?? distinct[0]
  const hasAssets = assets.length > 0

  useEffect(() => {
    if (!hasAssets) return
    let mounted = true
    void Promise.all([api.getPriceAlertSettings(), api.getTargetPriceAlerts()]).then(([settings, rules]) => {
      if (mounted) setLoaded({ settings: settings.data, rules: rules.data })
    }).catch(() => { if (mounted) setLoadError(true) })
    return () => { mounted = false }
  }, [loadAttempt, hasAssets])

  if (!asset) return <span style={textStyle}>Add a ticker to your watchlist to create a target alert.</span>
  if (loadError) return (
    <div style={controlsRow}>
      <StatusMessage tone="error" announce style={textStyle}>Target alerts could not load.</StatusMessage>
      <button type="button" data-testid="target-alert-retry" style={controlStyle} onClick={() => { setLoadError(false); setLoadAttempt(loadAttempt + 1) }}>Retry</button>
    </div>
  )
  if (!loaded) return <span style={textStyle} role="status">Loading target alerts…</span>

  const key = assetKey(asset)
  const matchesRule = (rule: TargetPriceAlert) => assetKey(rule) === key && rule.side === side
  const onSaved = (saved: TargetPriceAlert | null) => {
    setLoaded((previous) => previous && {
      ...previous,
      rules: [...previous.rules.filter((rule) => !matchesRule(rule)), ...(saved ? [saved] : [])],
    })
    onRuleSaved?.()
  }
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={controlsRow}>
        {showTicker && <label style={labelStyle}>Watchlist ticker
          <select data-testid="target-alert-ticker" style={controlStyle} value={key} onChange={(event) => setSelected(event.target.value)}>
            {distinct.map((item) => <option key={assetKey(item)} value={assetKey(item)}>{item.coin_name || item.symbol}</option>)}
          </select>
        </label>}
        <label style={labelStyle}>Target type
          <select data-testid="target-alert-side" style={controlStyle} value={side} onChange={(event) => setSide(event.target.value === 'sell' ? 'sell' : 'buy')}>
            <option value="buy">Buy at or below</option>
            <option value="sell">Sell at or above</option>
          </select>
        </label>
      </div>
      <TargetRuleForm key={`${key}:${side}`} asset={asset} side={side} rule={loaded.rules.find(matchesRule)} availability={loaded.settings} onSaved={onSaved} />
    </div>
  )
}

function TargetRuleForm({ asset, side, rule, availability, onSaved }: {
  asset: AlertAsset; side: TargetPriceAlert['side']; rule?: TargetPriceAlert; availability: Availability
  onSaved: (rule: TargetPriceAlert | null) => void
}) {
  const quotes = useStore((state) => state.quotes)
  const crypto = useStore((state) => state.crypto)
  const quote = alertQuote(asset.kind, asset.symbol, quotes, crypto)
  const checked = quote?.checkedAt && formatAlertTime(quote.checkedAt)
  const savedTarget = side === 'buy' ? asset.buy_target : asset.sell_target
  const [price, setPrice] = useState(String(rule?.threshold ?? (savedTarget || '')))
  const emailReady = channelReady('email', availability)
  const [channels, setChannels] = useState<Channels>({
    email: rule?.email ?? emailReady,
    discord: rule?.discord ?? (!emailReady && availability.discord_available),
    push: rule ? rule.push ?? false : !emailReady && !availability.discord_available && Boolean(availability.push_available),
  })
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)

  const save = async (action: 'save' | 'rearm' | 'remove') => {
    const threshold = action === 'remove' ? null : Number(price)
    if (threshold !== null && (!Number.isFinite(threshold) || threshold <= 0)) {
      setNotice({ text: 'Enter a positive alert price.', error: true })
      return
    }
    if (threshold !== null && !availableChannel(channels, availability)) {
      setNotice({ text: 'Choose an available delivery channel.', error: true })
      return
    }
    setSaving(true)
    setNotice(null)
    try {
      const { data } = await api.putTargetPriceAlert({ kind: asset.kind, symbol: asset.symbol, side, threshold, ...channels, rearm: action === 'rearm' })
      onSaved(data)
      setNotice({ text: action === 'remove' ? 'Target alert removed.' : action === 'rearm' ? 'Target alert re-armed.' : 'Target alert saved.' })
    } catch (error) {
      setNotice({ text: saveError(error, 'Target alert could not be saved.'), error: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void save('save') }} style={{ display: 'grid', gap: 8 }}>
      {quote && <p data-testid="target-alert-current-price" style={{ ...textStyle, margin: 0 }}>
        Latest price <strong style={{ color: 'var(--tx)' }}>{formatAlertPrice(quote.price)}</strong>{checked && ` · Checked ${checked}`}
      </p>}
      <fieldset disabled={saving} style={{ ...controlsRow, border: 0, margin: 0, padding: 0 }}>
        <label style={labelStyle}>Alert price ($)
          <input type="number" inputMode="decimal" step="any" style={{ ...controlStyle, width: 110 }} data-testid="target-alert-price" value={price} onChange={(event) => setPrice(event.target.value)} />
        </label>
        <ChannelChoices channels={channels} availability={availability} onChange={setChannels} prefix="target-alert" />
      </fieldset>
      {Number.isFinite(Number(price)) && Number(price) > 0 && (
        <p data-testid="target-alert-preview" style={{ ...textStyle, margin: 0 }}>
          Notify me when {asset.coin_name || asset.symbol} is {side === 'buy' ? 'at or below' : 'at or above'} {formatAlertPrice(Number(price))}.
        </p>
      )}
      {rule && (rule.triggered_at
        ? <StatusMessage tone="success" style={textStyle}>Triggered · Re-arm to receive another alert</StatusMessage>
        : <span style={textStyle}>Armed</span>)}
      <div style={controlsRow}>
        <button data-testid="target-alert-save" type="submit" style={primaryStyle} disabled={saving}>{saving ? 'Saving…' : 'Save target alert'}</button>
        {rule?.triggered_at && <button data-testid="target-alert-rearm" type="button" style={controlStyle} disabled={saving} onClick={() => void save('rearm')}>Re-arm with these settings</button>}
        {rule && <button data-testid="target-alert-remove" type="button" style={{ ...controlStyle, color: 'var(--danger)' }} disabled={saving} onClick={() => void save('remove')}>Remove alert</button>}
      </div>
      {notice && <StatusMessage tone={notice.error ? 'error' : 'success'} announce style={textStyle}>{notice.text}</StatusMessage>}
    </form>
  )
}
