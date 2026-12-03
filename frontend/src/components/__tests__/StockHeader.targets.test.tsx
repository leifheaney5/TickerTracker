import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StockHeader } from '../StockHeader'
import { useStore } from '../../state/store'
import type { WatchlistItem } from '../../api/types'

vi.mock('../PulseDial', () => ({ PulseDial: () => <span aria-hidden="true" /> }))

const trackedItem: WatchlistItem = {
  symbol: 'AAPL', position: 0, buy_target: 185, sell_target: 240, target: 240,
  alert_price: 0, alert_dir: 'above', alert_active: false, kind: 'stock',
}

beforeEach(() => {
  useStore.setState({
    currentUser: null, selected: 'AAPL', watchlist: [], fundamentals: {}, quotes: {}, flash: {},
    addWatch: vi.fn(), removeWatch: vi.fn(), updateWatch: vi.fn(async () => true),
  } as never)
})

describe('StockHeader targets', () => {
  it('offers an untracked ticker one honest combined action without an editor', () => {
    render(<StockHeader />)
    expect(screen.getByRole('button', { name: 'Track and set targets' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Buy at or below')).not.toBeInTheDocument()
    expect(screen.queryByTestId('stock-header-add-alert')).not.toBeInTheDocument()
  })

  it('opens the shared dual editor for a tracked ticker', async () => {
    const user = userEvent.setup()
    useStore.setState({ watchlist: [trackedItem] })
    render(<StockHeader />)
    await user.click(screen.getByRole('button', { name: 'Edit buy and sell targets' }))
    expect(screen.getByLabelText('Buy at or below')).toHaveValue(185)
    expect(screen.getByLabelText('Sell at or above')).toHaveValue(240)
  })

  it('links a signed-in user directly to a prefilled alert for the watched ticker', () => {
    useStore.setState({
      currentUser: { id: 1, email: 'alerts@example.test', name: 'Trader', email_verified: true, plan: 'free' },
      watchlist: [trackedItem],
    })
    render(<MemoryRouter><StockHeader /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Add alert for AAPL' }))
      .toHaveAttribute('href', '/alerts?new=1&symbol=AAPL&kind=stock')
  })
})
