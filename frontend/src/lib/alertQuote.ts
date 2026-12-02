import type { CryptoResponse, Quote, WatchlistItem } from '../api/types'

const stockSources = new Set(['finnhub', 'finnhub_ws', 'yahoo'])

export function alertQuote(kind: WatchlistItem['kind'], symbol: string, quotes: Record<string, Quote>, crypto: CryptoResponse | null) {
  if (kind === 'crypto') {
    if (crypto?.quoteMeta?.source !== 'coingecko' || crypto.quoteMeta.stale) return undefined
    const coin = crypto.coins.find((entry) => entry.id === symbol)
    if (coin && Number.isFinite(coin.price) && coin.price > 0) return { price: coin.price, checkedAt: crypto.quoteMeta.fetchedAt }
    return undefined
  }
  const quote = quotes[symbol]
  if (quote?.quote_source && !quote.quote_stale && stockSources.has(quote.quote_source) && Number.isFinite(quote.price) && quote.price > 0) {
    return { price: quote.price, checkedAt: quote.fetchedAt }
  }
  return undefined
}

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 8 })
const easternTime = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short',
})

export function formatAlertPrice(price: number) {
  return price > 0 && price < 1e-8 ? `$${price.toExponential(2)}` : currency.format(price)
}

export function formatAlertTime(iso?: string | null) {
  const time = iso ? Date.parse(iso) : NaN
  return Number.isFinite(time) ? easternTime.format(time) : ''
}
