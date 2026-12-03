import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MARKET_EXCHANGES, type MarketExchange, type MarketOverviewResponse } from '../api/types'
import { Treemap, heatColor, type TreemapItem } from '../charts/Treemap'
import { FinvizMarketMap } from '../components/FinvizMarketMap'
import { FullMarketMap } from '../components/FullMarketMap'
import { MarketStockDirectory } from '../components/MarketStockDirectory'
import { useMarketMap, useMarketOverview } from '../hooks/useMarketOverview'
import { asOf, capStr, cmoney, pct } from '../lib/format'
import { useStore } from '../state/store'
import { MarketOverview } from './MarketOverview'
import './market-views.css'

type Sub = 'market' | 'map' | 'sectors'
const SUB_TABS: { label: string; view: Sub }[] = [
  { label: 'Overview', view: 'market' }, { label: 'Map', view: 'map' }, { label: 'Sectors', view: 'sectors' },
]

function ExchangeSelector({
  value,
  onChange,
}: {
  value: MarketExchange | undefined
  onChange: (exchange: MarketExchange | undefined) => void
}) {
  return (
    <label className="market-view-exchange">
      <span>Exchange</span>
      <select value={value ?? ''} onChange={(event) => {
        const exchange = MARKET_EXCHANGES.find(({ value: option }) => option === event.target.value)
        onChange(exchange?.value)
      }} data-testid="market-view-exchange">
        <option value="">Nasdaq, NYSE &amp; AMEX</option>
        {MARKET_EXCHANGES.map(({ label, value: option }) => <option key={option} value={option}>{label}</option>)}
      </select>
    </label>
  )
}

function SnapshotTime({ snapshot, error }: { snapshot?: MarketOverviewResponse; error: boolean }) {
  if (!snapshot?.asOf) return null
  return (
    <p className="market-view-description">
      {snapshot.stale || error ? 'Last available quotes ' : 'Quotes '}
      {asOf(snapshot.asOf)}{snapshot.sessionDate ? ' · ' + snapshot.sessionDate : ''}
    </p>
  )
}

function StocksMarketMap() {
  const selectTicker = useStore((s) => s.setSelected)
  const [exchange, setExchange] = useState<MarketExchange>()
  const [sector, setSector] = useState<string>()
  const overview = useMarketOverview(exchange)
  const useEmbed = overview.data?.status === 'unconfigured'
  const map = useMarketMap(exchange, !useEmbed)
  const state = (map.loading || overview.loading) && !map.data ? 'loading'
    : map.error ? map.data ? 'partial' : 'unavailable'
    : overview.data?.status ?? (map.data?.items.length ? 'ready' : 'unavailable')

  if (useEmbed) return <FinvizMarketMap />

  return (
    <>
      <div className="market-view-toolbar">
        <ExchangeSelector value={exchange} onChange={(next) => { setExchange(next); setSector(undefined) }} />
        <SnapshotTime snapshot={overview.data} error={overview.error || map.error} />
      </div>
      <FullMarketMap items={map.data?.items ?? []} total={map.data?.total ?? 0} state={state}
        sector={sector} onSectorChange={setSector} onSelect={selectTicker} />
      <MarketStockDirectory exchange={exchange} sector={sector} enabled={Boolean(overview.data?.breadth.universeSize)} />
    </>
  )
}

function CryptoMarketMap() {
  const crypto = useStore((s) => s.crypto)
  const loadCrypto = useStore((s) => s.loadCrypto)
  const setView = useStore((s) => s.setView)
  const plotRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => { if (crypto == null) loadCrypto() }, [crypto, loadCrypto])
  useEffect(() => {
    const plot = plotRef.current
    if (!plot) return
    const resize = () => setWidth(Math.round(plot.getBoundingClientRect().width))
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(plot)
    return () => observer.disconnect()
  }, [])

  const items = useMemo<TreemapItem[]>(() => (crypto?.coins ?? []).map((coin) =>
    ({ sym: coin.symbol, value: coin.market_cap || 1, chg: coin.change_pct })), [crypto])
  const cryptoTip = useCallback((symbol: string) => {
    const coin = crypto?.coins.find(({ symbol: value }) => value === symbol)
    return coin ? [symbol, coin.name, cmoney(coin.price), pct(coin.change_pct)].join(' · ') : symbol
  }, [crypto])

  return (
    <section className="market-view-panel" aria-label="Crypto heatmap">
      <div className="market-view-crypto-scale">
        <span>−3.2%</span>
        <div style={{ background: 'linear-gradient(90deg, ' + [heatColor(-3.2), heatColor(0), heatColor(3.2)].join(', ') + ')' }} />
        <span>+3.2%</span>
      </div>
      <div ref={plotRef} className="market-view-crypto-plot">
        {items.length > 0 && width > 0
          ? <Treemap items={items} width={width} height={460} onTileClick={() => setView('crypto')} tipFor={cryptoTip} />
          : <p role="status">{crypto == null ? 'Loading crypto data…' : 'No data available.'}</p>}
      </div>
      <p className="market-view-description">Tiles are sized by market cap and colored by 24-hour price change.</p>
    </section>
  )
}

function MarketViewMap() {
  const [universe, setUniverse] = useState<'stocks' | 'crypto'>('stocks')
  return (
    <>
      <div className="market-view-nav" role="group" aria-label="Map asset type">
        <button type="button" data-testid="map-universe-stocks" aria-pressed={universe === 'stocks'} onClick={() => setUniverse('stocks')}>Stocks</button>
        <button type="button" data-testid="map-universe-crypto" aria-pressed={universe === 'crypto'} onClick={() => setUniverse('crypto')}>Crypto</button>
      </div>
      {universe === 'stocks' ? <StocksMarketMap /> : <CryptoMarketMap />}
    </>
  )
}

function SectorView() {
  const [exchange, setExchange] = useState<MarketExchange>()
  const { data, error, loading } = useMarketOverview(exchange)
  const rows = data?.sectors ?? []

  return (
    <>
      <div className="market-view-toolbar">
        <ExchangeSelector value={exchange} onChange={setExchange} />
        <SnapshotTime snapshot={data} error={error} />
      </div>
      <section className="market-view-panel" aria-labelledby="sector-performance-title">
        <h2 id="sector-performance-title">Daily sector moves</h2>
        <p className="market-view-description">Average daily move of quoted stocks in each sector, with all listed stocks included in the coverage count.</p>
        {data?.status === 'partial' && <p className="market-view-description" role="status">Some market data is missing from this snapshot.</p>}
        {rows.length ? (
          <div className="market-view-table-shell">
            <table className="market-view-table" data-testid="market-sector-performance">
              <thead><tr>
                <th scope="col">Sector</th><th scope="col">Listed</th><th scope="col">Quoted</th>
                <th scope="col">Known market cap</th><th scope="col">Average day move</th>
              </tr></thead>
              <tbody>
                {rows.map(({ name, count, quoted, marketCap, changePct }) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td>{count.toLocaleString()}</td>
                    <td>{quoted.toLocaleString()}</td>
                    <td>{marketCap === null ? '—' : capStr(marketCap)}</td>
                    <td data-direction={(changePct ?? 0) > 0 ? 'up' : (changePct ?? 0) < 0 ? 'down' : 'flat'}>
                      {changePct === null ? '—' : pct(changePct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="market-view-empty" role="status">{loading ? 'Loading sector data…'
          : data?.status === 'unconfigured' ? 'Connect a full-market data feed to load sector performance.'
          : 'Sector performance is temporarily unavailable.'}</p>}
      </section>
    </>
  )
}

export function MarketViews({ sub }: { sub: Sub }) {
  const setView = useStore((s) => s.setView)
  const loadFng = useStore((s) => s.loadFng)
  useEffect(() => {
    if (sub === 'market') loadFng()
  }, [sub, loadFng])

  const marketNav = (
    <nav aria-label="Market views" className="market-view-nav">
      {SUB_TABS.map((tab) => (
        <button key={tab.view} type="button" data-testid={'market-nav-' + tab.view} aria-current={tab.view === sub ? 'page' : undefined}
          onClick={() => setView(tab.view)}>{tab.label}</button>
      ))}
    </nav>
  )

  if (sub === 'market') return <MarketOverview navigation={marketNav} />

  return (
    <main className="market-view">
      <div className="market-view-inner">
        <header className="market-view-heading">
          <div>
            <h1>{sub === 'map' ? 'Market Map' : 'Sector Performance'}</h1>
          </div>
          {marketNav}
        </header>
        {sub === 'map' ? <MarketViewMap /> : <SectorView />}
      </div>
    </main>
  )
}
