import { useEffect, useRef, useState } from 'react'
import { useStore } from '../state/store'
import { FONT_SANS, FONT_MONO } from '../theme/tokens'
import { GROUPS, UNIVERSE } from '../data/universe'
import { Logo } from '../components/Logo'
import { Sparkline } from '../charts/Sparkline'
import { Skeleton } from '../components/Skeleton'
import { money, pct, capStr, volStr } from '../lib/format'
import { api } from '../api/client'
import type { WatchlistSentiment } from '../api/types'

// At-a-Glance + Deep Dive — ported from the prototype templates (lines 455-533
// and 662-671). One sortable table of the watchlist; a Watchlist/Fundamentals
// sub-toggle swaps between price columns and valuation metrics.

type SortDir = 'asc' | 'desc'
type Sub = 'overview' | 'deep'

interface Col { key: string; label: string; num: boolean }

const OV_COLS: Col[] = [
  { key: 'sym', label: 'Ticker', num: false }, { key: 'price', label: 'Price', num: true },
  { key: 'chg', label: '24H', num: true }, { key: 'cap', label: 'Mkt Cap', num: true },
  { key: 'pe', label: 'P/E', num: true }, { key: 'vol', label: 'Vol', num: true },
  { key: 'sector', label: 'Sector', num: false }, { key: 'industry', label: 'Industry', num: false },
  { key: 'trend', label: '30D Trend', num: false }, { key: 'buy_target', label: 'Buy ≤', num: true },
  { key: 'sell_target', label: 'Sell ≥', num: true },
]

function useNearbyRows(scope: string) {
  const viewport = useRef<HTMLDivElement>(null)
  const [nearby, setNearby] = useState<{ scope: string; symbols: string[] }>()

  useEffect(() => {
    const root = viewport.current
    if (!root) return
    const rows = [...root.querySelectorAll<HTMLElement>('[data-row-symbol]')]
    if (typeof IntersectionObserver === 'undefined') {
      setNearby({ scope, symbols: rows.map((row) => row.dataset.rowSymbol!) })
      return
    }
    const visible = new Set<Element>()
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target)
        else visible.delete(entry.target)
      }
      setNearby({ scope, symbols: rows.filter((row) => visible.has(row)).map((row) => row.dataset.rowSymbol!) })
    }, { root, rootMargin: '96px 0px' })
    rows.forEach((row) => observer.observe(row))
    return () => observer.disconnect()
  }, [scope])

  return { viewport, nearby: nearby?.scope === scope ? nearby.symbols : [] }
}

export function AtAGlance({ initialSub = 'overview' }: { initialSub?: Sub }) {
  const watchSymbols = useStore((s) => s.watchSymbols)
  const watchlist = useStore((s) => s.watchlist)
  const group = useStore((s) => s.group)
  const setGroup = useStore((s) => s.setGroup)
  const price = useStore((s) => s.price)
  const quotes = useStore((s) => s.quotes)
  const quoteMeta = useStore((s) => s.quoteMeta)
  const pollQuotes = useStore((s) => s.pollQuotes)
  const chg = useStore((s) => s.chg)
  const hasQuote = useStore((s) => s.hasQuote)
  const fundamentals = useStore((s) => s.fundamentals)
  const fundamentalsStatus = useStore((s) => s.fundamentalsStatus)
  const history = useStore((s) => s.history)
  const historyMeta = useStore((s) => s.historyMeta)
  const loadFundamentalsBatch = useStore((s) => s.loadFundamentalsBatch)
  const loadHistoryBatch = useStore((s) => s.loadHistoryBatch)
  const setSelected = useStore((s) => s.setSelected)
  const setView = useStore((s) => s.setView)

  const [sub, setSub] = useState<Sub>(initialSub)
  const [sortKey, setSortKey] = useState('sym')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [mood, setMood] = useState<{ key: string; value: WatchlistSentiment }>()

  const isDeep = sub === 'deep'
  const symbols = watchSymbols().filter((s) => group === 'All' || UNIVERSE[s]?.group === group)
  const symbolsKey = symbols.join(',')
  const { viewport, nearby } = useNearbyRows(sub + ':' + symbolsKey)
  const nearbyKey = nearby.join(',')
  const primaryReady = nearby.length > 0 && nearby.slice(0, 6).every((sym) =>
    Boolean(fundamentals[sym]) || fundamentalsStatus[sym] === 'unavailable')
  const sortNeedsFundamentals = !isDeep && ['cap', 'pe', 'sector'].includes(sortKey)

  useEffect(() => {
    if (!nearbyKey) return
    const rows = nearbyKey.split(',')
    let timer: number | undefined
    let active = true
    void loadFundamentalsBatch(rows).then(() => {
      if (!active) return
      const pending = rows.filter((symbol) => !useStore.getState().fundamentals[symbol])
      if (pending.length) timer = window.setTimeout(() => void loadFundamentalsBatch(pending, true), 2000)
    })
    return () => { active = false; window.clearTimeout(timer) }
  }, [nearbyKey, loadFundamentalsBatch])

  useEffect(() => {
    if (isDeep || !primaryReady || !nearbyKey) return
    const symbols = nearbyKey.split(',')
    let mounted = true
    let retry: number | undefined
    const timer = window.setTimeout(() => {
      void loadHistoryBatch(symbols, '1M').then(() => {
        if (!mounted) return
        const missing = symbols.filter((symbol) => !useStore.getState().history[`${symbol}:1M`]?.length)
        if (missing.length) retry = window.setTimeout(() => void loadHistoryBatch(missing, '1M'), 2500)
      })
    }, 300)
    return () => { mounted = false; window.clearTimeout(timer); window.clearTimeout(retry) }
  }, [isDeep, primaryReady, nearbyKey, loadHistoryBatch])

  useEffect(() => {
    if (!sortNeedsFundamentals || !nearbyKey || !primaryReady) return
    const timer = window.setTimeout(() => {
      const visible = new Set(nearbyKey.split(','))
      const remaining = symbolsKey.split(',').filter((symbol) => !visible.has(symbol))
      if (remaining.length) void loadFundamentalsBatch(remaining)
    }, 500)
    return () => window.clearTimeout(timer)
  }, [sortNeedsFundamentals, primaryReady, nearbyKey, symbolsKey, loadFundamentalsBatch])

  const sentiment = mood?.key === symbolsKey ? mood.value : null
  const sentimentCoverage = sentiment?.coverage ?? []
  const unavailable = sentimentCoverage.filter((row) => row.status === 'unavailable').length
  const stale = sentimentCoverage.filter((row) => row.status === 'stale').length
  const empty = sentimentCoverage.filter((row) => row.status === 'no_results').length
  const coverageNote = [
    unavailable > 0 && `${unavailable} ${unavailable === 1 ? 'source' : 'sources'} unavailable`,
    stale > 0 && `${stale} ${stale === 1 ? 'ticker has' : 'tickers have'} cached headlines`,
    empty > 0 && `${empty} ${empty === 1 ? 'ticker' : 'tickers'} without company headlines`,
  ].filter(Boolean).join(' · ')
  useEffect(() => {
    if (!symbolsKey || !primaryReady || sentiment) return
    let active = true
    const timer = window.setTimeout(() => {
      api.sentiment(symbolsKey.split(',')).then(({ data }) => {
        if (active) setMood({ key: symbolsKey, value: data })
      }).catch(() => { /* The watchlist is usable while sentiment is unavailable. */ })
    }, 750)
    return () => { active = false; window.clearTimeout(timer) }
  }, [symbolsKey, primaryReady, sentiment])

  const failedQuotes = !isDeep && nearby.some((sym) => quoteMeta[sym]?.status === 'unavailable' && !quotes[sym])
  const failedFundamentals = nearby.filter((sym) => !fundamentals[sym] && fundamentalsStatus[sym] === 'unavailable')
  const failedHistory = isDeep ? [] : nearby.filter((sym) =>
    !history[`${sym}:1M`]?.length && !history[`${sym}:3M`]?.length && historyMeta[`${sym}:1M`]?.status === 'unavailable')

  const fundOf = (sym: string) => fundamentals[sym]
  const targetsOf = (sym: string) => {
    const item = watchlist.find((w) => w.symbol === sym)
    return { buy: item?.buy_target ?? 0, sell: item?.sell_target ?? 0 }
  }

  const sortVal = (sym: string, key: string): number | string | undefined => {
    const u = UNIVERSE[sym] || ({} as typeof UNIVERSE[string])
    const f = fundOf(sym)
    switch (key) {
      case 'sym': return sym
      case 'price': return price(sym)
      case 'chg': return chg(sym)
      case 'cap': return f?.market_cap ?? undefined
      case 'pe': return f?.pe ?? undefined
      case 'vol': return quotes[sym]?.volume ?? 0
      case 'sector': return (f?.sector && f.sector !== '—' ? f.sector : u.sector) || ''
      case 'industry': return u.industry || ''
      case 'buy_target': return targetsOf(sym).buy
      case 'sell_target': return targetsOf(sym).sell
      default: return sym
    }
  }

  const sorted = symbols.slice().sort((a, b) => {
    const va = sortVal(a, sortKey)
    const vb = sortVal(b, sortKey)
    if (va == null || vb == null) return Number(va == null) - Number(vb == null) || a.localeCompare(b)
    let cmp: number
    if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb
    else cmp = String(va).localeCompare(String(vb))
    return sortDir === 'asc' ? cmp : -cmp
  })

  const onSort = (key: string) => {
    if (key === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir('asc') }
  }

  const groupTabStyle = (active: boolean): React.CSSProperties => ({
    padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontFamily: FONT_SANS, fontSize: '12px', whiteSpace: 'nowrap', flex: '0 0 auto',
    border: active ? '1px solid transparent' : '1px solid var(--line)', background: active ? 'var(--accent)' : 'transparent',
    color: active ? 'var(--accentInk)' : 'var(--tx2)', fontWeight: active ? 700 : 500,
  })
  const subStyle = (active: boolean): React.CSSProperties => ({
    padding: '7px 13px', borderRadius: 8, border: 'none', cursor: 'pointer', fontFamily: FONT_SANS, fontSize: '12.5px',
    fontWeight: active ? 700 : 500, background: active ? 'var(--cardHi)' : 'transparent', color: active ? 'var(--tx)' : 'var(--tx3)',
  })

  const DEEP_COLS = ['Ticker', 'P/E', 'P/S', 'P/B', 'PEG', 'EBITDA', 'FCF Yld', 'ROIC', 'Gr. Margin', 'Net Debt/EBITDA']

  return (
    <div ref={viewport} data-testid="watchlist-overview" style={{ flex: 1, overflow: 'auto', padding: 'var(--mpad,22px 26px)', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', flex: '0 0 auto' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: '21px', fontWeight: 800, letterSpacing: '-.02em', color: 'var(--tx)' }}>{isDeep ? 'Deep Dive' : 'At-a-Glance'}</span>
          <span style={{ fontSize: '13px', color: 'var(--tx2)' }}>{isDeep ? 'Valuation, profitability & leverage fundamentals across your watchlist' : `${symbols.length} tickers at a glance — click any column to sort`}</span>
          <div style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 10, background: 'var(--bg)', alignSelf: 'flex-start', marginTop: 8 }}>
            <button onClick={() => { setSub('overview'); setView('overview') }} style={subStyle(!isDeep)}>Watchlist</button>
            <button onClick={() => { setSub('deep'); setView('deep') }} style={subStyle(isDeep)}>Fundamentals</button>
          </div>
          {sentiment && sentiment.total > 0 && (
            <div style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '4px 10px', borderRadius: 20,
              background: sentiment.mood === 'Bullish' ? 'var(--upTint)' : sentiment.mood === 'Bearish' ? 'var(--downTint)' : 'var(--cardHi)',
              color: sentiment.mood === 'Bullish' ? 'var(--up)' : sentiment.mood === 'Bearish' ? 'var(--down)' : 'var(--tx2)',
              fontFamily: FONT_SANS, fontSize: '12px', fontWeight: 600, alignSelf: 'flex-start',
            }}>
              Watchlist mood: {sentiment.mood} ({sentiment.bullish}▲ / {sentiment.bearish}▼)
            </div>
          )}
          {sentiment && (coverageNote || (sentiment.total === 0 && sentimentCoverage.length > 0)) && (
            <span role="status" style={{ fontSize: '12px', color: 'var(--tx2)' }}>
              {coverageNote || 'No scored ticker headlines yet'}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
          {GROUPS.map((g) => <button key={g} onClick={() => setGroup(g)} style={groupTabStyle(g === group)}>{g}</button>)}
        </div>
      </div>

      {(failedQuotes || failedFundamentals.length > 0 || failedHistory.length > 0) && (
        <div role="status" style={{ color: 'var(--tx2)', fontSize: 12 }}>
          Some row data is unavailable.{' '}
          <button type="button" data-testid="retry-watchlist-metrics" style={groupTabStyle(false)} onClick={() => {
            if (failedQuotes) void pollQuotes()
            if (failedFundamentals.length) void loadFundamentalsBatch(failedFundamentals, true)
            if (failedHistory.length) void loadHistoryBatch(failedHistory, '1M', true)
          }}>Retry</button>
        </div>
      )}

      <div style={{ border: '1px solid var(--line)', borderRadius: 16, overflow: 'hidden', background: 'var(--card)', flex: '0 0 auto' }}>
        <div style={{ overflowX: 'auto' }}>
          {!isDeep ? (
            <div style={{ minWidth: 1300 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(170px,1.4fr) 110px 92px 120px 70px 120px 150px 160px 130px 120px 120px', background: 'var(--panel)', borderBottom: '1px solid var(--line)' }}>
                {OV_COLS.map((c) => (
                  <div key={c.key} onClick={() => onSort(c.key)} style={{ padding: '12px 12px', fontSize: '11px', fontWeight: 600, letterSpacing: '.04em', color: sortKey === c.key ? 'var(--tx2)' : 'var(--tx3)', cursor: 'pointer', userSelect: 'none' }}>
                    {c.label}{sortKey === c.key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </div>
                ))}
              </div>
              {sorted.length === 0 && (
                <div style={{ padding: '36px 18px', textAlign: 'center', color: 'var(--tx3)', fontSize: '13px' }}>
                  Your watchlist is empty — add tickers from the Dashboard or Screener.
                </div>
              )}
              {sorted.map((sym) => {
                const u = UNIVERSE[sym] || ({ name: sym, sector: '—', industry: '—' } as typeof UNIVERSE[string])
                const f = fundOf(sym)
                const live = hasQuote(sym)
                const q = quotes[sym]
                const c = chg(sym)
                const up = c >= 0
                const sector = f?.sector && f.sector !== '—' ? f.sector : u.sector
                const targets = targetsOf(sym)
                const missingFacts = fundamentalsStatus[sym] === 'unavailable'
                const missingQuote = quoteMeta[sym]?.status === 'unavailable'
                const missingTrend = !history[`${sym}:1M`]?.length && !history[`${sym}:3M`]?.length && historyMeta[`${sym}:1M`]?.status === 'unavailable'
                return (
                  <div key={sym} data-row-symbol={sym} style={{ display: 'grid', gridTemplateColumns: 'minmax(170px,1.4fr) 110px 92px 120px 70px 120px 150px 160px 130px 120px 120px', alignItems: 'center', borderTop: '1px solid var(--line)' }}>
                    <div onClick={() => { setSelected(sym); setView('dashboard') }} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '13px 14px', cursor: 'pointer', minWidth: 0 }}>
                      <Logo symbol={sym} size={28} />
                      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                        <span style={{ fontWeight: 700, fontSize: '13.5px', color: 'var(--tx)' }}>{sym}</span>
                        <span style={{ fontSize: '11px', color: 'var(--tx3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</span>
                      </div>
                    </div>
                    <div style={{ padding: '13px 12px', fontFamily: FONT_MONO, fontSize: '13.5px', fontWeight: 500, color: 'var(--tx)' }}>{live ? money(price(sym)) : missingQuote ? '—' : <Skeleton inline width={60} height={13} />}</div>
                    <div style={{ padding: '13px 12px' }}>{live ? <span style={{ fontFamily: FONT_MONO, fontSize: '11.5px', fontWeight: 600, padding: '2px 7px', borderRadius: 6, background: up ? 'var(--upTint)' : 'var(--downTint)', color: up ? 'var(--up)' : 'var(--down)' }}>{pct(c)}</span> : missingQuote ? '—' : <Skeleton inline width={44} height={16} />}</div>
                    <div style={{ padding: '13px 12px', fontFamily: FONT_MONO, fontSize: '12.5px', color: 'var(--tx)' }}>{f ? capStr(f.market_cap) : missingFacts ? '—' : <Skeleton inline width={52} height={12} />}</div>
                    <div style={{ padding: '13px 12px', fontFamily: FONT_MONO, fontSize: '12.5px', color: 'var(--tx2)' }}>{f ? (f.pe ? f.pe : '—') : missingFacts ? '—' : <Skeleton inline width={34} height={12} />}</div>
                    <div style={{ padding: '13px 12px', fontFamily: FONT_MONO, fontSize: '12.5px', color: 'var(--tx2)' }}>{q ? (q.volume ? volStr(q.volume) : '—') : missingQuote ? '—' : <Skeleton inline width={44} height={12} />}</div>
                    <div style={{ padding: '13px 12px', fontSize: '12px', color: 'var(--tx2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sector}</div>
                    <div style={{ padding: '13px 12px', fontSize: '12px', color: 'var(--tx2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.industry || '—'}</div>
                    <div style={{ padding: '13px 12px' }}>{missingTrend ? '—' : <Sparkline symbol={sym} />}</div>
                    <div style={{ padding: '13px 12px', fontFamily: FONT_MONO, fontSize: '12.5px', color: targets.buy ? 'var(--tx)' : 'var(--tx3)' }}>{targets.buy ? money(targets.buy) : '—'}</div>
                    <div style={{ padding: '13px 12px', fontFamily: FONT_MONO, fontSize: '12.5px', color: targets.sell ? 'var(--tx)' : 'var(--tx3)' }}>{targets.sell ? money(targets.sell) : '—'}</div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div style={{ minWidth: 980 }}>
              <div style={{ display: 'grid', gridTemplateColumns: `minmax(160px,1.4fr) repeat(${DEEP_COLS.length - 1}, 1fr)`, background: 'var(--panel)', borderBottom: '1px solid var(--line)' }}>
                {DEEP_COLS.map((h) => <div key={h} style={{ padding: '12px 12px', fontSize: '11px', fontWeight: 600, letterSpacing: '.04em', color: 'var(--tx3)' }}>{h}</div>)}
              </div>
              {sorted.length === 0 && (
                <div style={{ padding: '36px 18px', textAlign: 'center', color: 'var(--tx3)', fontSize: '13px' }}>
                  Your watchlist is empty — add tickers from the Dashboard or Screener.
                </div>
              )}
              {sorted.map((sym) => {
                const f = fundOf(sym)
                const missingFacts = fundamentalsStatus[sym] === 'unavailable'
                return (
                  <div key={sym} data-row-symbol={sym} data-testid={`deep-dive-row-${sym}`} onClick={() => { setSelected(sym); setView('dashboard') }} style={{ display: 'grid', gridTemplateColumns: `minmax(160px,1.4fr) repeat(${DEEP_COLS.length - 1}, 1fr)`, alignItems: 'center', borderTop: '1px solid var(--line)', cursor: 'pointer' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '13px 12px', minWidth: 0 }}>
                      <Logo symbol={sym} size={26} />
                      <span style={{ fontWeight: 700, fontSize: '13px', color: 'var(--tx)' }}>{sym}</span>
                    </div>
                    {/* Only P/E is available from the fundamentals payload. */}
                    {DEEP_COLS.slice(1).map((column, i) => <div key={column} data-testid={i === 0 ? `deep-dive-cell-pe-${sym}` : undefined} style={{ padding: '13px 12px', fontFamily: FONT_MONO, fontSize: '12.5px', color: 'var(--tx2)' }}>
                      {i > 0 ? '—' : f || missingFacts ? f?.pe || '—' : <Skeleton inline width={40} height={12} />}
                    </div>)}
                  </div>
                )
              })}
              <div style={{ padding: '10px 16px', borderTop: '1px solid var(--line)', fontSize: '11.5px', color: 'var(--tx3)', fontFamily: FONT_SANS, fontStyle: 'italic' }}>
                Extended ratios require a premium data feed — coming soon.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
