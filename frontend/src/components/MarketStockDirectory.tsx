import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { MarketExchange } from '../api/types'
import { useMarketStocks } from '../hooks/useMarketOverview'
import { capStr, money, pct, volStr } from '../lib/format'

interface Props {
  exchange?: MarketExchange
  sector?: string
  enabled?: boolean
}

const pageSize = 50

function MarketDirectory({ exchange, sector, enabled = true }: Props) {
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const { data, loading, error } = useMarketStocks(exchange, sector, query, page, pageSize, enabled)
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize))

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setQuery(input.trim())
    setPage(1)
  }

  if (!enabled) return null

  return (
    <section className="market-panel market-directory" aria-labelledby="market-directory-title" data-testid="market-stock-directory">
      <div className="market-panel-heading">
        <div>
          <h2 id="market-directory-title">Listed stocks</h2>
          <p className="market-muted" aria-live="polite">
            {loading ? 'Loading listed stocks…' : data ? `${data.total.toLocaleString('en-US')} ${query ? 'matching' : 'listed'} stocks` : 'Stock directory unavailable'}
          </p>
        </div>
        <form className="market-directory-search" role="search" onSubmit={search}>
          <input type="search" value={input} maxLength={80} onChange={(event) => setInput(event.target.value)}
            aria-label="Search listed stocks" placeholder="Symbol or company" data-testid="market-stock-search" />
          <button type="submit" data-testid="market-stock-search-submit">Search</button>
        </form>
      </div>
      {error && <p className="market-muted" role="status">{data ? 'Showing the previously loaded stocks.' : 'The stock directory could not load.'}</p>}
      {data?.items.length ? (
        <div className="market-directory-table-wrap">
          <table className="market-movers-table market-directory-table" aria-label="Listed stocks">
            <thead><tr><th scope="col">Ticker</th><th scope="col">Exchange</th><th scope="col">Sector</th><th scope="col">Last</th><th scope="col">Day %</th><th scope="col">Volume</th><th scope="col">Market cap</th></tr></thead>
            <tbody>
              {data.items.map((stock) => (
                <tr key={stock.symbol}>
                  <th scope="row"><Link to={`/ticker/${encodeURIComponent(stock.symbol)}`} data-testid={`market-directory-${stock.symbol}`}>
                    {stock.symbol}{stock.name !== stock.symbol && <small>{stock.name}</small>}
                  </Link></th>
                  <td>{stock.exchange}</td><td>{stock.sector || '—'}</td>
                  <td>{stock.price == null ? '—' : money(stock.price)}</td>
                  <td>{stock.change_pct == null ? '—' : <span className="market-change" data-direction={stock.change_pct > 0 ? 'up' : stock.change_pct < 0 ? 'down' : 'flat'}>{pct(stock.change_pct)}</span>}</td>
                  <td>{volStr(stock.volume ?? 0)}</td>
                  <td>{capStr(stock.market_cap ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : data && <p className="market-empty" role="status">No stocks match the current filters.</p>}
      {(pageCount > 1 || page > 1) && <div className="market-directory-pagination" aria-label="Stock pages">
        <button type="button" onClick={() => setPage(page - 1)} disabled={page <= 1} data-testid="market-stocks-previous">Previous</button>
        <span className="market-muted" aria-live="polite">{loading ? `Loading page ${page}` : `Page ${page} of ${pageCount}`}</span>
        <button type="button" onClick={() => setPage(page + 1)} disabled={loading || page >= pageCount} data-testid="market-stocks-next">Next</button>
      </div>}
    </section>
  )
}

export function MarketStockDirectory(props: Props) {
  return <MarketDirectory key={`${props.exchange ?? ''}:${props.sector ?? ''}`} {...props} />
}
