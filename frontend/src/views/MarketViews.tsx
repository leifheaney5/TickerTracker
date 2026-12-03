import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../state/store'
import { FONT_SANS, FONT_MONO } from '../theme/tokens'
import { SECTORS, HM, hmChange, hmExchange } from '../data/market'
import { Treemap, heatColor, type TreemapItem } from '../charts/Treemap'
import { UNIVERSE } from '../data/universe'
import { MarketOverview } from './MarketOverview'

type Sub = 'market' | 'map' | 'sectors'
const SUB_TABS: { label: string; view: Sub }[] = [
  { label: 'Overview', view: 'market' }, { label: 'Map', view: 'map' }, { label: 'Sectors', view: 'sectors' },
]
const SEC_TFS = ['1D', '1W', '1M', '3M', 'YTD', '1Y']
type Universe = 'stocks' | 'crypto'
// Sector chips for the Map: 'All' + every real HM sector key.
const SECTOR_KEYS = ['All', ...Object.keys(HM)]

export function MarketViews({ sub }: { sub: Sub }) {
  const setView = useStore((s) => s.setView)
  const loadFng = useStore((s) => s.loadFng)
  const setSelected = useStore((s) => s.setSelected)
  const crypto = useStore((s) => s.crypto)
  const loadCrypto = useStore((s) => s.loadCrypto)
  // Do NOT subscribe to s.quotes here. Tile geometry (market cap) and tile color
  // (hmChange — a static deterministic hash) don't depend on live quotes.
  // Subscribing would cause a full mapItems rebuild + Treemap re-layout on every
  // 60s poll. Instead, stockTip reads the price lazily via getState() at hover
  // time, satisfying the accurate-numbers rule without triggering re-renders.
  const [secTf, setSecTf] = useState('1M')
  const [mapW, setMapW] = useState(800)
  const mapRef = useRef<HTMLDivElement | null>(null)
  const [universe, setUniverse] = useState<Universe>('stocks')
  const [sector, setSector] = useState<string>('All')
  const [exchange, setExchange] = useState<'All' | 'NASDAQ' | 'NYSE'>('All')

  // Load crypto lazily the first time the crypto universe is chosen.
  useEffect(() => { if (universe === 'crypto' && crypto == null) loadCrypto() }, [universe, crypto, loadCrypto])

  useEffect(() => {
    if (sub === 'market') loadFng()
  }, [sub, loadFng])
  useEffect(() => {
    const el = mapRef.current
    if (!el) return
    const update = () => { const w = Math.round(el.getBoundingClientRect().width); if (w) setMapW(w) }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [sub])

  const subStyle = (active: boolean): React.CSSProperties => ({
    padding: '7px 13px', borderRadius: 8, border: 'none', cursor: 'pointer', fontFamily: FONT_SANS, fontSize: '12.5px',
    fontWeight: active ? 700 : 500, background: active ? 'var(--cardHi)' : 'transparent', color: active ? 'var(--tx)' : 'var(--tx3)',
  })

  const marketNav = (
    <nav aria-label="Market views" style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 10, background: 'var(--panel)', border: '1px solid var(--line)', alignSelf: 'flex-start' }}>
      {SUB_TABS.map((t) => (
        <button key={t.view} type="button" data-testid={`market-nav-${t.view}`} aria-current={t.view === sub ? 'page' : undefined}
          onClick={() => setView(t.view)} style={subStyle(t.view === sub)}>{t.label}</button>
      ))}
    </nav>
  )

  const header = (title: string, description: string) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      <h1 style={{ margin: 0, fontSize: '21px', fontWeight: 800, letterSpacing: '-.02em', color: 'var(--tx)' }}>{title}</h1>
      <span style={{ fontSize: '13px', color: 'var(--tx2)' }}>{description}</span>
      {marketNav}
    </div>
  )

  // Map items derive from the chosen universe + sector. Stocks come from the
  // synthetic HM set (filterable by sector); crypto from the live CoinGecko feed.
  // Memoized so a quote poll (which only updates s.quotes, not these inputs)
  // does NOT rebuild the array or cascade into Treemap's squarify layout.
  const mapItems = useMemo<TreemapItem[]>(() => {
    if (universe === 'stocks') {
      const rows = sector === 'All' ? Object.values(HM).flat() : (HM[sector] || [])
      return rows
        .filter(([sym]) => exchange === 'All' || hmExchange(sym) === exchange)
        .map(([sym, cap]) => ({ sym, value: cap, chg: hmChange(sym) }))
    }
    return (crypto?.coins || []).map((c) => ({ sym: c.symbol, value: c.market_cap || 1, chg: c.change_pct }))
  }, [universe, sector, exchange, crypto])

  // useCallback gives Treemap (memo'd) a stable tipFor reference.
  // stockTip has no reactive closure deps — price is read lazily via getState().
  // cryptoTip captures `crypto` from store; update when that changes.
  const stockTip = useCallback((sym: string) => {
    const name = UNIVERSE[sym]?.name || sym
    // Read price lazily at hover time via getState() so we never subscribe to
    // s.quotes (which would re-render + re-layout every 60s poll). This still
    // satisfies the accurate-numbers rule: getState() returns the latest quote,
    // and we omit the price until a real quote has loaded (never the seed value).
    const p = useStore.getState().quotes[sym]?.price
    const chg = hmChange(sym)
    const priceStr = p != null ? ` · $${p.toFixed(2)}` : ''
    return `${sym} · ${name}${priceStr} · ${(chg >= 0 ? '+' : '') + chg.toFixed(1)}%`
  }, [])
  const cryptoTip = useCallback((sym: string) => {
    const c = crypto?.coins.find((x) => x.symbol === sym)
    if (!c) return sym
    return `${sym} · ${c.name} · $${c.price.toLocaleString('en-US')} · ${(c.change_pct >= 0 ? '+' : '') + c.change_pct.toFixed(1)}%`
  }, [crypto])

  if (sub === 'market') return <MarketOverview navigation={marketNav} />

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: 'var(--mpad,22px 26px)', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {sub === 'map' && (
        <>
          {header('Market Map', 'Explore stocks and crypto by sector and daily move')}
          <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 16, padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12, flex: '0 0 auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 10, background: 'var(--bg)' }}>
                <button data-testid="map-universe-stocks" onClick={() => setUniverse('stocks')} style={subStyle(universe === 'stocks')}>Stocks</button>
                <button data-testid="map-universe-crypto" onClick={() => setUniverse('crypto')} style={subStyle(universe === 'crypto')}>Crypto</button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: '10.5px', color: 'var(--tx3)', fontFamily: FONT_MONO }}>−3%</span>
                <div style={{ width: 124, height: 8, borderRadius: 4, background: `linear-gradient(90deg,${heatColor(-3.2)},${heatColor(0)},${heatColor(3.2)})` }} />
                <span style={{ fontSize: '10.5px', color: 'var(--tx3)', fontFamily: FONT_MONO }}>+3%</span>
              </div>
            </div>
            {universe === 'stocks' && (
              <div data-testid="map-sector-chips" style={{ display: 'flex', gap: 6, overflowX: 'auto', flexWrap: 'nowrap', paddingBottom: 2 }}>
                {SECTOR_KEYS.map((s) => (
                  <button key={s} data-testid={`map-sector-chip-${s}`} onClick={() => setSector(s)} style={{ ...subStyle(s === sector), flex: '0 0 auto', whiteSpace: 'nowrap' }}>{s === 'All' ? 'All sectors' : s}</button>
                ))}
              </div>
            )}
            {universe === 'stocks' && (
              <div data-testid="map-exchange-filter" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: '11px', color: 'var(--tx3)', marginRight: 2 }}>Exchange</span>
                {(['All', 'NASDAQ', 'NYSE'] as const).map((x) => (
                  <button key={x} data-testid={`map-exchange-${x}`} onClick={() => setExchange(x)} style={{ ...subStyle(x === exchange), flex: '0 0 auto', whiteSpace: 'nowrap' }}>{x === 'All' ? 'All exchanges' : x}</button>
                ))}
              </div>
            )}
            <div ref={mapRef} style={{ position: 'relative', width: '100%', height: 460, background: 'var(--bg)', borderRadius: 6, overflow: 'hidden' }}>
              {mapItems.length > 0 ? (
                <Treemap
                  items={mapItems}
                  width={mapW}
                  height={460}
                  onTileClick={universe === 'stocks' ? (sym) => setSelected(sym) : () => setView('crypto')}
                  tipFor={universe === 'stocks' ? stockTip : cryptoTip}
                />
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--tx3)', fontSize: '13px' }}>
                  {universe === 'crypto' && crypto == null ? 'Loading…' : 'No data available.'}
                </div>
              )}
            </div>
            <span style={{ fontSize: '11px', color: 'var(--tx3)' }}>{universe === 'stocks' ? 'Illustrative stock data · example moves and reference market caps · open a tile for its ticker' : 'Tile size = market cap · color = 24-hour change · open a tile for Crypto'}</span>
          </div>
        </>
      )}

      {sub === 'sectors' && (
        <>
          {header('Sector Performance', 'How every sector is performing across timeframes — green is up, red is down')}
          <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 16, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 12, flex: '0 0 auto' }}>
            <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--tx)' }}>Performance Matrix · % change</span>
            <div data-testid="sectors-performance-matrix" style={{ overflowX: 'auto' }}>
              <div style={{ minWidth: 640 }}>
                <div style={{ display: 'grid', gridTemplateColumns: `minmax(150px,1.4fr) repeat(${SEC_TFS.length}, 1fr)`, gap: 4 }}>
                  <div />
                  {SEC_TFS.map((t) => <div key={t} style={{ textAlign: 'center', fontSize: 11, fontWeight: 600, color: 'var(--tx3)', padding: '4px 0' }}>{t}</div>)}
                  {SECTORS.map((s) => (
                    <div key={s.name} style={{ display: 'contents' }}>
                      <div style={{ fontSize: 12.5, color: 'var(--tx)', padding: '6px 8px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</div>
                      {SEC_TFS.map((t) => (
                        <div key={t} style={{ background: 'var(--line)', borderRadius: 5, textAlign: 'center', padding: '8px 0', fontFamily: FONT_MONO, fontSize: 11.5, fontWeight: 600, color: 'var(--tx3)' }}>—</div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <span style={{ fontSize: '11.5px', color: 'var(--tx3)', fontStyle: 'italic' }}>Simulated data — live sector performance data coming soon.</span>
          </div>
          <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 16, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14, flex: '0 0 auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--tx)' }}>Ranked · {secTf} performance</span>
              <div style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 10, background: 'var(--bg)' }}>
                {SEC_TFS.map((t) => <button key={t} onClick={() => setSecTf(t)} style={subStyle(t === secTf)}>{t}</button>)}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {SECTORS.map((s) => (
                <div key={s.name} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '5px 0' }}>
                  <span style={{ width: 148, flex: '0 0 auto', fontSize: '12.5px', color: 'var(--tx)', textAlign: 'right', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</span>
                  <div style={{ flex: 1, height: 15, borderRadius: 4, background: 'var(--line)', overflow: 'hidden' }}><div style={{ height: '100%', width: '0%' }} /></div>
                  <span style={{ width: 62, flex: '0 0 auto', fontFamily: FONT_MONO, fontSize: '12.5px', fontWeight: 600, color: 'var(--tx3)' }}>—</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
