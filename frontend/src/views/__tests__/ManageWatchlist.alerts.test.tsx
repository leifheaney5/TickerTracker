import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import type { WatchlistItemFull } from '../../api/types'
import { useStore } from '../../state/store'
import { ManageWatchlist } from '../ManageWatchlist'

const watchedStock: WatchlistItemFull = {
  symbol: 'ORCL', position: 0, watchlist_id: 42, buy_target: 0, sell_target: 0,
  alert_price: 0, alert_active: false, alert_dir: 'above', kind: 'stock', locked: false,
}

it('links eligible watchlist rows to stock and crypto alerts', () => {
  useStore.setState({
    currentUser: { id: 1, email: 'alerts@example.test', name: 'Trader', email_verified: true, plan: 'free' },
    watchlists: [{ id: 42, name: 'My watchlist', position: 0, share_token: null, items: [
      watchedStock,
      { ...watchedStock, symbol: 'bitcoin-cash', position: 1, kind: 'crypto' },
      { ...watchedStock, symbol: 'NBIS', position: 2, locked: true },
    ] }],
  })
  render(<MemoryRouter><ManageWatchlist /></MemoryRouter>)

  expect(screen.getByRole('link', { name: 'Add alert for ORCL' }))
    .toHaveAttribute('href', '/alerts?new=1&symbol=ORCL&kind=stock')
  expect(screen.getByRole('link', { name: 'Add alert for bitcoin-cash' }))
    .toHaveAttribute('href', '/alerts?new=1&symbol=bitcoin-cash&kind=crypto')
  expect(screen.queryByRole('link', { name: 'Add alert for NBIS' })).not.toBeInTheDocument()
})
