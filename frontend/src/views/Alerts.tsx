import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import type { AlertDeliveryState, AlertTriggerReceipt, NotificationChannel, PriceAlertSettings, TargetPriceAlert, WatchlistItem } from '../api/types'
import { Logo } from '../components/Logo'
import { StatusIcon, StatusMessage } from '../components/StatusMessage'
import { TargetAlertControls } from '../components/PriceAlertControls'
import { alertQuote, formatAlertPrice, formatAlertTime } from '../lib/alertQuote'
import { pct } from '../lib/format'
import { useStore } from '../state/store'
import './alerts.css'

const channels: Record<NotificationChannel, string> = { email: 'Email', discord: 'Discord', push: 'Browser' }
const channelOrder: NotificationChannel[] = ['email', 'discord', 'push']
const deliveryLabels: Record<AlertDeliveryState, string> = {
  pending: 'Queued', sending: 'Sending', sent: 'Accepted', failed: 'Failed',
  unknown: 'Unconfirmed', expired: 'Expired', cancelled: 'Canceled',
}

function assetName(item: { symbol: string; kind: WatchlistItem['kind'] }, watchlist: WatchlistItem[]) {
  return watchlist.find((asset) => asset.kind === item.kind && asset.symbol === item.symbol)?.coin_name || item.symbol
}

function ruleKey(rule: TargetPriceAlert) {
  return `${rule.kind}-${rule.symbol}-${rule.side}`
}

function AlertAsset({ symbol, kind, name }: { symbol: string; kind: WatchlistItem['kind']; name: string }) {
  return <Link className="alerts-asset" to={kind === 'stock' ? `/ticker/${encodeURIComponent(symbol)}` : '/crypto'} data-testid={`alert-symbol-${symbol}`}>
    {kind === 'stock' && <div aria-hidden="true"><Logo symbol={symbol} size={32} /></div>}
    <span>{name}</span>
  </Link>
}

function LatestQuote({ item }: { item: Pick<WatchlistItem, 'kind' | 'symbol'> }) {
  const quotes = useStore((state) => state.quotes)
  const crypto = useStore((state) => state.crypto)
  const quote = alertQuote(item.kind, item.symbol, quotes, crypto)
  const checked = formatAlertTime(quote?.checkedAt)
  return <div className="alerts-price">
    <strong>{quote ? formatAlertPrice(quote.price) : 'Quote unavailable'}</strong>
    <span>{checked ? `Checked ${checked}` : quote ? 'Latest quote' : ''}</span>
  </div>
}

function DeliveryStatuses({ selected, deliveries = {} }: { selected: NotificationChannel[]; deliveries?: AlertTriggerReceipt['deliveries'] }) {
  const listed = channelOrder.filter((channel) => selected.includes(channel) || deliveries[channel])
  if (!listed.length) return null
  return <ul className="alerts-delivery" aria-label="Delivery channels">
    {listed.map((channel) => {
      const status = deliveries[channel]
      return <li key={channel} data-status={status} title={status === 'sent' ? 'Accepted by the delivery provider' : undefined}>
        {status === 'sent' && <StatusIcon tone="success" />}
        {status === 'failed' && <StatusIcon tone="error" />}
        {status === 'expired' && <StatusIcon tone="warning" />}
        {channels[channel]}{status && ` · ${deliveryLabels[status]}`}
      </li>
    })}
  </ul>
}

function TargetRule({ rule, name, onEdit }: { rule: TargetPriceAlert; name: string; onEdit: () => void }) {
  const trigger = rule.last_trigger
  const triggeredAt = formatAlertTime(trigger?.observed_at ?? rule.triggered_at)
  const selected = channelOrder.filter((channel) => rule[channel])
  return <li className="alerts-rule" data-testid={`saved-alert-${ruleKey(rule)}`}>
    <div className="alerts-rule-main">
      <AlertAsset symbol={rule.symbol} kind={rule.kind} name={name} />
      <div className="alerts-price-rule">{rule.side === 'buy' ? 'Buy at or below' : 'Sell at or above'} <strong>{formatAlertPrice(rule.threshold)}</strong></div>
    </div>
    <LatestQuote item={rule} />
    <div className="alerts-rule-status">
      <div className="alerts-status-heading">
        <span className={`alerts-status ${rule.triggered_at ? 'alerts-status-triggered' : 'alerts-status-armed'}`}>{rule.triggered_at ? <><StatusIcon tone="success" />Triggered</> : 'Armed'}</span>
        {triggeredAt && <span className="alerts-muted">{triggeredAt}</span>}
      </div>
      {trigger && <span className="alerts-muted">Observed {formatAlertPrice(trigger.price)}</span>}
      <DeliveryStatuses selected={selected} deliveries={trigger?.deliveries} />
    </div>
    <button type="button" className="alerts-secondary alerts-edit" onClick={onEdit} aria-label={`Edit ${name} ${rule.side} alert`} data-testid={`edit-alert-${ruleKey(rule)}`}>Edit</button>
  </li>
}

function CustomRule({ item, listName, onRemove }: { item: WatchlistItem; listName?: string; onRemove: () => void }) {
  const name = item.coin_name || item.symbol
  return <li className="alerts-rule" data-testid={`saved-custom-alert-${item.kind}-${item.symbol}`}>
    <div className="alerts-rule-main">
      <AlertAsset symbol={item.symbol} kind={item.kind} name={name} />
      <div className="alerts-price-rule">{item.alert_dir === 'below' ? 'At or below' : 'At or above'} <strong>{formatAlertPrice(item.alert_price)}</strong></div>
      {listName && <span className="alerts-muted">{listName}</span>}
    </div>
    <LatestQuote item={item} />
    <div className="alerts-rule-status">
      <span className={`alerts-status ${item.alert_active ? 'alerts-status-armed' : ''}`}>{item.alert_active ? 'Armed' : 'Paused'}</span>
    </div>
    <div className="alerts-edit alerts-actions">
      <Link to="/watchlist" className="alerts-secondary" aria-label={`Edit ${name} custom alert on the watchlist`} data-testid={`edit-custom-alert-${item.symbol}`}>Edit</Link>
      <button type="button" className="alerts-secondary alerts-danger" onClick={onRemove} aria-label={`Remove ${name} custom alert`} data-testid={`remove-custom-alert-${item.symbol}`}>Remove</button>
    </div>
  </li>
}

function MoverRule({ settings, watchlist }: { settings: PriceAlertSettings; watchlist: WatchlistItem[] }) {
  const selected = channelOrder.filter((channel) => settings[`movers_${channel}`])
  const hit = settings.last_mover
  return <li className="alerts-rule" data-testid="saved-mover-rule">
    <div className="alerts-rule-main">
      <strong>Watchlist movers</strong>
      <span className="alerts-price-rule">±{settings.movers_threshold}% across all watchlists</span>
    </div>
    <div className="alerts-price" />
    <div className="alerts-rule-status">
      <span className="alerts-status alerts-status-armed">Enabled</span>
      {hit && <span className="alerts-muted">Last hit {assetName(hit, watchlist)} {pct(hit.change_pct)} · {formatAlertTime(hit.observed_at)}</span>}
      <DeliveryStatuses selected={selected} deliveries={hit?.deliveries} />
    </div>
    <Link to="/settings#watchlist-movers" className="alerts-secondary alerts-edit" aria-label="Edit watchlist movers" data-testid="edit-mover-rule">Edit</Link>
  </li>
}

function SavedAlerts() {
  const [params, setParams] = useSearchParams()
  const watchlist = useStore((state) => state.watchlist)
  const watchlists = useStore((state) => state.watchlists)
  const loadCrypto = useStore((state) => state.loadCrypto)
  const updateWatch = useStore((state) => state.updateWatch)
  const updateListWatch = useStore((state) => state.updateListWatch)
  const [data, setData] = useState<{ rules: TargetPriceAlert[]; settings: PriceAlertSettings | null } | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [notice, setNotice] = useState('')

  const hasCrypto = watchlist.some((item) => item.kind === 'crypto')
  useEffect(() => {
    if (hasCrypto) void loadCrypto()
  }, [hasCrypto, loadCrypto])

  useEffect(() => {
    let mounted = true
    let inFlight = false
    const read = async () => {
      if (inFlight || document.visibilityState === 'hidden') return
      inFlight = true
      const [rules, settings] = await Promise.allSettled([api.getTargetPriceAlerts(), api.getPriceAlertSettings()])
      inFlight = false
      if (!mounted) return
      setLoadError(rules.status === 'rejected')
      if (rules.status === 'fulfilled') {
        setData((previous) => ({ rules: rules.value.data ?? [], settings: settings.status === 'fulfilled' ? settings.value.data : previous?.settings ?? null }))
      }
    }
    void read()
    const timer = window.setInterval(() => void read(), 30000)
    const refreshVisible = () => { if (document.visibilityState === 'visible') void read() }
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      mounted = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [refresh])

  const targets = data?.rules ?? []
  const settings = data?.settings
  const custom = watchlists.length > 0
    ? watchlists.flatMap((list) => list.items.filter((item) => !item.locked && item.alert_price > 0)
      .map((item) => ({ item, name: list.name, listId: list.id, key: `${list.id}-${item.kind}-${item.symbol}` })))
    : watchlist.filter((item) => item.alert_price > 0)
      .map((item) => ({ item, name: undefined, listId: undefined, key: `${item.kind}-${item.symbol}` }))
  const hasMovers = settings?.movers_threshold != null
  const hasRules = targets.length > 0 || custom.length > 0 || hasMovers
  const edit = params.get('edit') === '1'
  const showComposer = edit || params.get('new') === '1'
  const requested = params.get('symbol')
  const kind = params.get('kind')
  const draftAsset = watchlist.find((item) => item.symbol === requested && (!kind || item.kind === kind))
  const requestedSide = params.get('side')
  const draftSide = requestedSide === 'buy' || requestedSide === 'sell' ? requestedSide : undefined
  const composerHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (showComposer) composerHeading.current?.focus()
  }, [showComposer, requested, draftSide])
  const closeComposer = () => setParams({}, { replace: true })

  return <>
    <header className="alerts-heading">
      <h1>Alerts</h1>
      {watchlist.length > 0
        ? <button type="button" className="alerts-primary" onClick={() => { setNotice(''); setParams({ new: '1' }) }} data-testid="new-alert">New alert</button>
        : <Link to="/watchlist" className="alerts-primary" data-testid="alerts-empty-cta">Manage watchlist</Link>}
    </header>

    {showComposer && <section className="alerts-panel alerts-composer" aria-labelledby="alert-form-heading">
      <header>
        <div>
          <h2 id="alert-form-heading" ref={composerHeading} tabIndex={-1}>{edit ? 'Edit price alert' : 'New price alert'}</h2>
          {draftAsset && <span className="alerts-muted" data-testid="alert-editor-asset">{draftAsset.coin_name || draftAsset.symbol}</span>}
        </div>
        <button type="button" className="alerts-secondary" onClick={closeComposer} data-testid="cancel-alert-editor">Cancel</button>
      </header>
      <TargetAlertControls key={`${requested}:${kind}:${draftSide}:${edit}:${draftAsset?.symbol ?? 'picker'}`} assets={draftAsset ? [draftAsset] : watchlist}
        showTicker={!draftAsset} initialSide={draftSide} onRuleSaved={() => {
          setNotice('Alert settings updated.')
          setRefresh((value) => value + 1)
          closeComposer()
        }} />
    </section>}

    <section className="alerts-panel" aria-labelledby="saved-alerts-heading">
      <header className="alerts-list-heading">
        <h2 id="saved-alerts-heading">Saved alerts</h2>
        <Link to="/settings#notification-delivery" data-testid="alerts-delivery-settings">Delivery settings</Link>
      </header>
      {notice && <p className="alerts-message"><StatusMessage tone="success" announce>{notice}</StatusMessage></p>}
      {loadError && <div className="alerts-message">
        <StatusMessage tone="error" announce>Could not load saved price alerts.</StatusMessage>
        <button type="button" className="alerts-secondary" onClick={() => { setLoadError(false); setRefresh((value) => value + 1) }} data-testid="retry-saved-alerts">Retry</button>
      </div>}
      {hasRules && <ul className="alerts-rules" aria-label="Saved alert rules">
        {targets.map((rule) => <TargetRule key={ruleKey(rule)} rule={rule} name={assetName(rule, watchlist)} onEdit={() => {
          setNotice('')
          setParams({ edit: '1', symbol: rule.symbol, kind: rule.kind, side: rule.side })
        }} />)}
        {custom.map(({ item, name, listId, key }) => <CustomRule key={key} item={item} listName={name} onRemove={() => {
          if (listId !== undefined) void updateListWatch(listId, item.symbol, { alert_price: 0 })
          else void updateWatch(item.symbol, { alert_price: 0 })
        }} />)}
        {hasMovers && <MoverRule settings={settings} watchlist={watchlist} />}
      </ul>}
      {!hasRules && !loadError && <p className="alerts-message" role={!data ? 'status' : undefined}>
        {!data ? 'Loading alerts…' : watchlist.length ? 'Create a price alert to monitor a watched ticker.' : 'Add a ticker to your watchlist to create a price alert.'}
      </p>}
    </section>
  </>
}

export function Alerts() {
  const currentUser = useStore((state) => state.currentUser)
  const openAuth = useStore((state) => state.openAuth)
  return <div className="alerts-scroll">
    <div className="alerts-page">
      {currentUser ? <SavedAlerts key={currentUser.id} /> : <>
        <header className="alerts-heading"><h1>Alerts</h1></header>
        <section className="alerts-panel alerts-message" aria-label="Sign in to manage alerts">
          <p>Sign in to create and manage your alerts.</p>
          <button type="button" className="alerts-primary" onClick={() => openAuth('login')} data-testid="alerts-sign-in">Sign in</button>
        </section>
      </>}
    </div>
  </div>
}
