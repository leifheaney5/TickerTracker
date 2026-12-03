import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Treemap, heatColor } from '../charts/Treemap'
import { useMarketOverview } from '../hooks/useMarketOverview'
import { asOf, money, pct, volStr } from '../lib/format'
import { useStore } from '../state/store'
import './market-overview.css'

type OverviewData = ReturnType<typeof useMarketOverview>
type Stocks = OverviewData['stocks']

const MOVER_TABS = [
  { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Decliners' },
  { id: 'mostActive', label: 'Most active' },
] as const

function direction(change: number) {
  return change > 0 ? 'up' : change < 0 ? 'down' : 'flat'
}

function Change({ value }: { value: number }) {
  return <span className="market-change" data-direction={direction(value)}>{pct(value)}</span>
}

function tickerPath(symbol: string) {
  return '/ticker/' + encodeURIComponent(symbol)
}

function Benchmarks({ benchmarks }: Pick<OverviewData, 'benchmarks'>) {
  return (
    <section className="market-benchmarks" aria-label="Benchmark ETFs">
      {benchmarks.map(({ symbol, name, quote }) => (
        <Link key={symbol} className="market-benchmark" data-testid={`market-benchmark-${symbol}`}
          to={tickerPath(symbol)}>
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

function Breadth({ breadth }: Pick<OverviewData, 'breadth'>) {
  const { advancing, declining, flat, total, universeSize } = breadth
  const readings = [
    { label: 'Advancing', value: advancing, direction: 'up' },
    { label: 'Unchanged', value: flat, direction: 'flat' },
    { label: 'Declining', value: declining, direction: 'down' },
  ]

  return (
    <div className="market-breadth">
      <div className="market-breadth-header">
        <strong>Market breadth</strong>
        <span className="market-muted">{total} of {universeSize} tracked stocks quoted</span>
      </div>
      {total > 0 && (
        <>
          <div className="market-breadth-bar" aria-hidden="true">
            {readings.map((item) => <span key={item.label} data-direction={item.direction} style={{ flexGrow: item.value }} />)}
          </div>
          <div className="market-breadth-labels">
            {readings.map((item) => <span key={item.label} data-direction={item.direction}><b>{item.value}</b> {item.label}</span>)}
          </div>
        </>
      )}
    </div>
  )
}

function Heatmap({ stocks, mapItems, breadth, quotesLoading, quoteError }: Pick<OverviewData,
  'stocks' | 'mapItems' | 'breadth' | 'quotesLoading' | 'quoteError'>) {
  const selectTicker = useStore((s) => s.setSelected)
  const [sector, setSector] = useState('')
  const [width, setWidth] = useState(640)
  const surface = useRef<HTMLDivElement>(null)
  const bySymbol = useMemo(() => new Map(stocks.map((stock) => [stock.symbol, stock])), [stocks])
  const sectors = [...new Set(stocks.map(({ sector }) => sector))].sort()
  const activeSector = sectors.includes(sector) ? sector : ''
  const tiles = useMemo(
    () => activeSector ? mapItems.filter(({ sym }) => bySymbol.get(sym)?.sector === activeSector) : mapItems,
    [activeSector, mapItems, bySymbol],
  )
  const stockTooltip = useCallback((symbol: string) => {
    const stock = bySymbol.get(symbol)
    return stock ? `${symbol} · ${money(stock.quote.price)} · ${pct(stock.quote.change_pct)}` : symbol
  }, [bySymbol])

  useEffect(() => {
    const node = surface.current
    if (!node) return
    const resize = () => {
      const next = Math.round(node.getBoundingClientRect().width)
      if (next > 0) setWidth(next)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <section className="market-panel" aria-labelledby="home-heatmap-title">
      <div className="market-panel-heading">
        <div>
          <h2 id="home-heatmap-title">Stock heatmap</h2>
          <p className="market-muted">Daily change by stock. Equal-sized tiles.</p>
        </div>
        <select aria-label="Heatmap sector" data-testid="home-heatmap-sector" value={activeSector}
          onChange={(event) => setSector(event.target.value)} disabled={sectors.length === 0}>
          <option value="">All sectors</option>
          {sectors.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>
      <div className="market-heatmap" ref={surface} aria-busy={quotesLoading}>
        {tiles.length ? <Treemap items={tiles} width={width} height={width < 560 ? 265 : 325}
          onTileClick={selectTicker} tipFor={stockTooltip} />
          : <p className="market-empty">{quotesLoading ? 'Loading stock quotes…' : 'Stock quotes are temporarily unavailable.'}</p>}
      </div>
      {quoteError && tiles.length > 0 && <p className="market-muted" role="status">Showing the last available snapshot.</p>}
      {tiles.length > 0 && (
        <div className="market-heatmap-legend" aria-label="Price-change scale from declines to gains">
          <span>−3.2%</span>
          <span aria-hidden="true" style={{ background: `linear-gradient(90deg,${heatColor(-3.2)},${heatColor(0)},${heatColor(3.2)})` }} />
          <span>+3.2%</span>
        </div>
      )}
      <Breadth breadth={breadth} />
    </section>
  )
}

function Movers({ gainers, losers, mostActive, volumeCoverage, breadth, quotesLoading }: Pick<OverviewData,
  'gainers' | 'losers' | 'mostActive' | 'volumeCoverage' | 'breadth' | 'quotesLoading'>) {
  const [tab, setTab] = useState<typeof MOVER_TABS[number]['id']>('gainers')
  const rows = { gainers, losers, mostActive }[tab]
  const message = quotesLoading ? 'Loading stock quotes…'
    : tab === 'mostActive' ? 'Share volume is unavailable for this snapshot.'
      : breadth.total === 0 ? 'Stock quotes are temporarily unavailable.'
        : tab === 'gainers' ? 'No advancing stocks in this snapshot.' : 'No declining stocks in this snapshot.'

  return (
    <section className="market-panel market-movers" aria-labelledby="home-movers-title">
      <div className="market-panel-heading">
        <div>
          <h2 id="home-movers-title">Stock movers</h2>
          <p className="market-muted">{tab === 'mostActive'
            ? `Reported share volume · ${volumeCoverage} of ${breadth.total} quoted stocks`
            : 'Daily moves across tracked US stocks'}</p>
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
            {rows.map(({ symbol, name, quote }) => (
              <tr key={symbol}>
                <th scope="row"><Link to={tickerPath(symbol)} data-testid={`market-mover-${symbol}`}>
                  {symbol}{name !== symbol && <small>{name}</small>}
                </Link></th>
                <td>{money(quote.price)}</td><td><Change value={quote.change_pct} /></td><td>{Number.isFinite(quote.volume) && quote.volume > 0 ? volStr(quote.volume) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="market-empty" role="status">{message}</p>}
    </section>
  )
}

function Sectors({ stocks, quotesLoading }: { stocks: Stocks; quotesLoading: boolean }) {
  const totals = new Map<string, { sum: number; count: number }>()
  for (const { sector, quote } of stocks) {
    const previous = totals.get(sector) ?? { sum: 0, count: 0 }
    totals.set(sector, { sum: previous.sum + quote.change_pct, count: previous.count + 1 })
  }
  const groups = [...totals].map(([name, { sum, count }]) => ({ name, count, change: sum / count }))
    .sort((a, b) => b.change - a.change)

  return (
    <section className="market-panel" aria-labelledby="home-sectors-title">
      <div className="market-panel-heading">
        <div>
          <h2 id="home-sectors-title">Sector snapshot</h2>
          <p className="market-muted">Average daily move across quoted stocks in each sector</p>
        </div>
      </div>
      {groups.length ? (
        <ul className="market-sector-list">
          {groups.map(({ name, count, change }) => (
            <li key={name}>
              <b>{name}</b><span className="market-muted">{count} {count === 1 ? 'stock' : 'stocks'}</span>
              <Change value={change} />
            </li>
          ))}
        </ul>
      ) : <p className="market-empty">{quotesLoading ? 'Loading sector snapshot…' : 'Sector moves are unavailable.'}</p>}
    </section>
  )
}

function Headlines({ headlines, headlinesLoading, headlinesError }: Pick<OverviewData,
  'headlines' | 'headlinesLoading' | 'headlinesError'>) {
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

export function MarketOverview({ navigation }: { navigation: ReactNode }) {
  const data = useMarketOverview()
  const fng = useStore((s) => s.fng)

  return (
    <main className="market-home" data-testid="market-home">
      <div className="market-home-inner">
        <header className="market-home-heading">
          <div>
            <h1>Market Overview</h1>
            <div className="market-session" aria-live="polite">
              {data.marketStatus && data.marketStatus !== 'Unknown' && <strong>{data.marketStatus}</strong>}
              {data.fetchedAt && <span>Quotes checked {asOf(data.fetchedAt).replace('as of ', '')}</span>}
              {data.quotesLoading && <span>Loading quotes…</span>}
            </div>
          </div>
          {navigation}
        </header>
        <Benchmarks benchmarks={data.benchmarks} />
        <div className="market-home-grid">
          <Heatmap {...data} />
          <Movers {...data} />
          <Sectors stocks={data.stocks} quotesLoading={data.quotesLoading} />
          <Headlines {...data} />
        </div>
        {fng && <Link to="/crypto/fear-and-greed" className="market-crypto-link" data-testid="market-crypto-sentiment">
          Crypto Fear &amp; Greed <strong>{fng.value} · {fng.label}</strong>
        </Link>}
      </div>
    </main>
  )
}
