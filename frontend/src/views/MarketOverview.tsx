import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { MARKET_EXCHANGES, type MarketExchange, type MarketOverviewResponse, type MarketStock } from '../api/types'
import { heatColor } from '../charts/Treemap'
import { FullMarketMap } from '../components/FullMarketMap'
import { MarketStockDirectory } from '../components/MarketStockDirectory'
import { useMarketMap, useMarketOverview, useMarketPageExtras, useMarketSample } from '../hooks/useMarketOverview'
import { money, pct, volStr } from '../lib/format'
import { useStore } from '../state/store'
import './market-overview.css'

type PageExtras = ReturnType<typeof useMarketPageExtras>

const MOVER_TABS = [
  { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Decliners' },
  { id: 'mostActive', label: 'Most active' },
] as const

function Change({ value }: { value: number | null }) {
  if (value == null) return <span className="market-muted">—</span>
  return <span className="market-change" data-direction={value > 0 ? 'up' : value < 0 ? 'down' : 'flat'}>{pct(value)}</span>
}

function tickerPath(symbol: string) {
  return '/ticker/' + encodeURIComponent(symbol)
}

function Benchmarks({ benchmarks }: Pick<PageExtras, 'benchmarks'>) {
  return (
    <section className="market-benchmarks" aria-label="Benchmark ETFs">
      {benchmarks.map(({ symbol, name, quote }) => (
        <Link key={symbol} className="market-benchmark" data-testid={`market-benchmark-${symbol}`} to={tickerPath(symbol)}>
          <span className="market-benchmark-name">{name}</span>
          <span className="market-muted">{symbol} · ETF</span>
          <span className="market-benchmark-value">
            <strong>{quote ? money(quote.price) : '—'}</strong>
            {quote && <Change value={quote.change_pct} />}
          </span>
        </Link>
      ))}
    </section>
  )
}

function Breadth({ breadth, exchangeCoverage, sample }: Pick<MarketOverviewResponse, 'breadth' | 'exchangeCoverage'> & { sample: boolean }) {
  const { advancing, declining, flat, total, universeSize } = breadth
  const readings = [
    { label: 'Advancing', value: advancing, direction: 'up' },
    { label: 'Unchanged', value: flat, direction: 'flat' },
    { label: 'Declining', value: declining, direction: 'down' },
  ]

  return (
    <section className="market-panel market-breadth" aria-labelledby="market-breadth-title">
      <div className="market-panel-heading">
        <h2 id="market-breadth-title">{sample ? 'Sample breadth' : 'Market breadth'}</h2>
        <span className="market-muted">{total.toLocaleString('en-US')} of {universeSize.toLocaleString('en-US')} {sample ? 'sample' : 'listed'} stocks quoted</span>
      </div>
      {total > 0 && (
        <>
          <div className="market-breadth-bar" aria-hidden="true">
            {readings.map((item) => <span key={item.label} data-direction={item.direction} style={{ flexGrow: item.value }} />)}
          </div>
          <div className="market-breadth-labels">
            {readings.map((item) => <span key={item.label} data-direction={item.direction}><b>{item.value.toLocaleString('en-US')}</b> {item.label}</span>)}
          </div>
        </>
      )}
      {!sample && <ul className="market-coverage-list" aria-label="Quote coverage by exchange">
        {exchangeCoverage.map(({ exchange, listed, quoted, available }) => (
          <li key={exchange}><strong>{MARKET_EXCHANGES.find(({ value }) => value === exchange)?.label ?? exchange}</strong>
            {' '}{available ? `${quoted.toLocaleString('en-US')} / ${listed.toLocaleString('en-US')}` : 'Feed unavailable'}</li>
        ))}
      </ul>}
    </section>
  )
}

function Movers({ snapshot, loading, sample }: { snapshot?: MarketOverviewResponse; loading: boolean; sample: boolean }) {
  const [tab, setTab] = useState<typeof MOVER_TABS[number]['id']>('gainers')
  const rows = snapshot?.[tab] ?? []
  const quoted = snapshot?.breadth.total ?? 0
  const message = loading ? 'Loading stock quotes…' : quoted === 0 ? 'Stock quotes are unavailable.'
    : tab === 'mostActive' ? 'Share volume is unavailable for this snapshot.'
      : tab === 'gainers' ? 'No advancing stocks in this snapshot.' : 'No declining stocks in this snapshot.'

  return (
    <section className="market-panel market-movers" aria-labelledby="home-movers-title">
      <div className="market-panel-heading">
        <div>
          <h2 id="home-movers-title">Stock movers</h2>
          <p className="market-muted">{tab === 'mostActive'
            ? `Reported share volume · ${(snapshot?.volumeCoverage ?? 0).toLocaleString('en-US')} of ${quoted.toLocaleString('en-US')} quoted stocks`
            : sample ? 'Daily moves across the stock sample' : 'Daily moves across the selected market'}</p>
        </div>
      </div>
      <div className="market-segmented" role="group" aria-label="Rank stocks by">
        {MOVER_TABS.map(({ id, label }) => (
          <button type="button" key={id} data-testid={`market-movers-${id}`} aria-pressed={id === tab}
            onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {rows.length ? (
        <table className="market-movers-table" aria-label={MOVER_TABS.find(({ id }) => tab === id)?.label}>
          <thead><tr><th scope="col">Ticker</th><th scope="col">Last</th><th scope="col">Day %</th><th scope="col">Volume</th></tr></thead>
          <tbody>
            {rows.map(({ symbol, name, price, change_pct, volume }) => (
              <tr key={symbol}>
                <th scope="row"><Link to={tickerPath(symbol)} data-testid={`market-mover-${symbol}`}>
                  {symbol}{name !== symbol && <small>{name}</small>}
                </Link></th>
                <td>{price == null ? '—' : money(price)}</td><td><Change value={change_pct} /></td>
                <td>{volStr(volume ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="market-empty" role="status">{message}</p>}
    </section>
  )
}

function Sectors({ sectors, loading }: { sectors: MarketOverviewResponse['sectors']; loading: boolean }) {
  return (
    <section className="market-panel" aria-labelledby="home-sectors-title">
      <div className="market-panel-heading">
        <div>
          <h2 id="home-sectors-title">Sector snapshot</h2>
          <p className="market-muted">Average daily move across quoted stocks in each sector</p>
        </div>
      </div>
      {sectors.length ? (
        <ul className="market-sector-list">
          {sectors.map(({ name, count, quoted, changePct }) => (
            <li key={name}>
              <b>{name}</b><span className="market-muted">{quoted.toLocaleString('en-US')} / {count.toLocaleString('en-US')} quoted</span>
              <Change value={changePct} />
            </li>
          ))}
        </ul>
      ) : <p className="market-empty">{loading ? 'Loading sector snapshot…' : 'Sector moves are unavailable.'}</p>}
    </section>
  )
}

function Headlines({ headlines, headlinesLoading, headlinesError }: Pick<PageExtras, 'headlines' | 'headlinesLoading' | 'headlinesError'>) {
  return (
    <section className="market-panel" aria-labelledby="home-headlines-title">
      <div className="market-panel-heading"><h2 id="home-headlines-title">Market headlines</h2></div>
      {headlines.length > 0 ? (
        <ul className="market-news-list">
          {headlines.map(({ url, headline, source, datetime }, index) => (
            <li key={`${url}-${index}`}>
              <a href={url} target="_blank" rel="noopener noreferrer" data-testid={`market-headline-${index}`}>
                <small>{[source, datetime].filter(Boolean).join(' · ')}</small>
                <span>{headline}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : <p className="market-empty" role="status">{headlinesLoading ? 'Loading headlines…'
        : headlinesError ? 'Market headlines are temporarily unavailable.' : 'No recent market headlines.'}</p>}
    </section>
  )
}

function SampleHeatmap({ rows, sector, onSectorChange, loading }: {
  rows: MarketStock[]
  sector?: string
  onSectorChange: (sector?: string) => void
  loading: boolean
}) {
  const sectors = [...new Set(rows.map((stock) => stock.sector))].sort()
  const current = sector && sectors.includes(sector) ? sector : undefined
  const shown = current ? rows.filter((stock) => stock.sector === current) : rows

  return (
    <section className="market-panel" aria-labelledby="sample-heatmap-title">
      <div className="market-panel-heading">
        <div>
          <h2 id="sample-heatmap-title">Stock heatmap</h2>
          <p className="market-muted">Sample stocks · equal-sized tiles</p>
        </div>
        <select data-testid="market-sample-sector" aria-label="Sample heatmap sector" value={current ?? ''}
          onChange={(event) => onSectorChange(event.target.value || undefined)} disabled={sectors.length === 0}>
          <option value="">All sectors</option>
          {sectors.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>
      {shown.length > 0 ? (
        <div className="market-sample-heatmap">
          {shown.map(({ symbol, change_pct }) => (
            <Link to={tickerPath(symbol)} key={symbol} data-testid={`market-sample-${symbol}`}
              style={{ background: heatColor(change_pct ?? 0) }}>
              <strong>{symbol}</strong><span>{pct(change_pct ?? 0)}</span>
            </Link>
          ))}
        </div>
      ) : <p className="market-empty" role="status">{loading ? 'Loading sample quotes…' : 'Sample quotes are unavailable.'}</p>}
    </section>
  )
}

const quoteTime = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short',
})

export function MarketOverview({ navigation }: { navigation: ReactNode }) {
  const [exchange, setExchange] = useState<MarketExchange>()
  const [sector, setSector] = useState<string>()
  const snapshot = useMarketOverview(exchange)
  const extras = useMarketPageExtras()
  const selectTicker = useStore((s) => s.setSelected)
  const fng = useStore((s) => s.fng)
  const market = snapshot.data
  const status = market?.status ?? (snapshot.loading ? 'loading' : 'unavailable')
  const useSample = status === 'unconfigured'
  const sample = useMarketSample(useSample)
  const summary = useSample ? sample.data?.summary : market
  const available = status === 'ready' || status === 'partial'
  const map = useMarketMap(exchange, available || Boolean(market?.breadth.universeSize))
  const asOf = market?.asOf ? new Date(market.asOf) : null
  const mapState = map.loading ? 'loading' : map.error ? map.data?.items.length ? 'partial' : 'unavailable' : status

  return (
    <main className="market-home" data-testid="market-home">
      <div className="market-home-inner">
        <header className="market-home-heading">
          <div>
            <h1>Market Overview</h1>
            <div className="market-session" aria-live="polite">
              {extras.marketStatus && extras.marketStatus !== 'Unknown' && <strong>{extras.marketStatus}</strong>}
              {asOf && Number.isFinite(asOf.getTime()) && <span>FMP snapshot · Latest quote {quoteTime.format(asOf)}</span>}
              {snapshot.loading && <span>Loading U.S. market snapshot…</span>}
            </div>
          </div>
          <div className="market-scope-controls">
            {!useSample && <select aria-label="Stock exchange" data-testid="market-exchange" value={exchange ?? ''}
              onChange={(event) => {
                setExchange(MARKET_EXCHANGES.find(({ value }) => value === event.target.value)?.value)
                setSector(undefined)
              }}>
              <option value="">Nasdaq, NYSE &amp; AMEX</option>
              {MARKET_EXCHANGES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>}
            {navigation}
          </div>
        </header>
        <Benchmarks benchmarks={extras.benchmarks} />
        {status === 'unconfigured' && <p className="market-status-warning" role="status">Showing a 26-stock sample. The full-market feed is not connected.</p>}
        {available && (status === 'partial' || market?.stale || snapshot.error) &&
          <p className="market-status-warning" role="status">Some exchange data is unavailable or from an earlier snapshot. See quote coverage below.</p>}
        {summary && summary.breadth.universeSize > 0 && <Breadth breadth={summary.breadth} exchangeCoverage={summary.exchangeCoverage} sample={useSample} />}
        <div className="market-home-grid">
          {useSample ? <SampleHeatmap rows={sample.data?.rows ?? []} loading={sample.loading} sector={sector} onSectorChange={setSector} />
            : <FullMarketMap items={map.data?.items ?? []} total={map.data?.total ?? 0} onSelect={selectTicker}
              state={mapState} compact sector={sector} onSectorChange={setSector} />}
          <Movers snapshot={summary} loading={useSample ? sample.loading : snapshot.loading} sample={useSample} />
          <Sectors sectors={summary?.sectors ?? []} loading={useSample ? sample.loading : snapshot.loading} />
          <Headlines {...extras} />
        </div>
        <MarketStockDirectory exchange={exchange} sector={sector} enabled={available || Boolean(market?.breadth.universeSize)} />
        {fng && <Link to="/crypto/fear-and-greed" className="market-crypto-link" data-testid="market-crypto-sentiment">
          Crypto Fear &amp; Greed <strong>{fng.value} · {fng.label}</strong>
        </Link>}
      </div>
    </main>
  )
}
