import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type Result } from '../../api/client'
import type { PriceAlertSettings, TargetPriceAlert, WatchlistItem } from '../../api/types'
import { useStore } from '../../state/store'
import { Alerts } from '../Alerts'

function response<T>(data: T): Result<T> {
  return { data, source: 'db', stale: false, fetchedAt: '' }
}

const notificationSettings: PriceAlertSettings = {
  movers_threshold: 5, movers_email: false, movers_discord: true,
  email_available: true, email_delivery_ready: true, discord_available: true,
  last_mover: { kind: 'stock', symbol: 'NBIS', change_pct: -5.5, price: 80,
    observed_at: '2026-12-02T16:34:00Z', deliveries: { discord: 'sent' } },
}
const oracle: WatchlistItem = {
  symbol: 'ORCL', position: 0, kind: 'stock', buy_target: 100, sell_target: 115,
  alert_price: 0, alert_dir: 'above', alert_active: false,
}
const nbis: WatchlistItem = {
  ...oracle, symbol: 'NBIS', position: 1, buy_target: 0, sell_target: 0,
  alert_price: 80, alert_dir: 'below', alert_active: false,
}
const hit: TargetPriceAlert = {
  kind: 'stock', symbol: 'ORCL', side: 'sell', threshold: 115, email: true, discord: true,
  triggered_at: '2026-12-02T16:35:00Z',
  last_trigger: {
    price: 115.07, observed_at: '2026-12-02T16:35:00Z', deliveries: { email: 'sent', discord: 'unknown' },
  },
}
const quote = {
  price: 117, change_pct: 1, day_open: 114, day_high: 117, day_low: 114,
  prev_close: 115, volume: 100, fetchedAt: '2026-12-02T16:38:00Z', quote_source: 'finnhub',
}

function renderAlerts(path = '/alerts') {
  return render(<MemoryRouter initialEntries={[path]}><Alerts /></MemoryRouter>)
}

describe('saved alert workspace', () => {
  beforeEach(() => {
    useStore.setState({
      currentUser: { id: 1, email: 'alerts@example.test', name: 'Trader', email_verified: true, plan: 'free' },
      watchlist: [oracle, nbis], watchlists: [], crypto: null,
      quotes: { ORCL: quote, NBIS: { ...quote, price: 555, quote_source: 'mock' } },
    })
    vi.spyOn(api, 'getTargetPriceAlerts').mockResolvedValue(response([hit]))
    vi.spyOn(api, 'getPriceAlertSettings').mockResolvedValue(response(notificationSettings))
  })
  afterEach(() => vi.restoreAllMocks())

  it('lists saved targets, legacy rules, movers and distinct delivery states', async () => {
    renderAlerts()
    const saved = within(await screen.findByTestId('saved-alert-stock-ORCL-sell'))
    expect(saved.getByText('Sell at or above')).toBeInTheDocument()
    expect(saved.getByText('$117.00')).toBeInTheDocument()
    expect(saved.getByText('Observed $115.07')).toBeInTheDocument()
    expect(saved.getByText('Email · Accepted')).toBeInTheDocument()
    expect(saved.getByText('Discord · Unconfirmed')).toBeInTheDocument()
    expect(within(screen.getByTestId('saved-custom-alert-stock-NBIS')).getByText('Quote unavailable')).toBeInTheDocument()
    expect(screen.queryByText('$555.00')).toBeNull()
    const movers = screen.getByTestId('saved-mover-rule')
    expect(movers).toHaveTextContent('±5% across all watchlists')
    expect(movers).toHaveTextContent('Last hit NBIS -5.50%')
    expect(movers).toHaveTextContent('Discord · Accepted')
  })

  it('opens the exact saved side for editing even when the ticker has both targets', async () => {
    const user = userEvent.setup()
    renderAlerts()
    await user.click(await screen.findByTestId('edit-alert-stock-ORCL-sell'))
    expect(screen.getByRole('heading', { name: 'Edit price alert' })).toHaveFocus()
    expect(await screen.findByTestId('target-alert-side')).toHaveValue('sell')
    expect(screen.getByTestId('target-alert-price')).toHaveValue(115)
  })

  it('opens a shortcut for the chosen ticker and refreshes the list after saving', async () => {
    const user = userEvent.setup()
    const added: TargetPriceAlert = { ...hit, symbol: 'NBIS', side: 'buy', threshold: 80, triggered_at: null, last_trigger: null }
    vi.mocked(api.getTargetPriceAlerts).mockResolvedValueOnce(response([hit])).mockResolvedValueOnce(response([hit]))
      .mockResolvedValue(response([hit, added]))
    const save = vi.spyOn(api, 'putTargetPriceAlert').mockResolvedValue(response(added))

    renderAlerts('/alerts?new=1&symbol=NBIS&kind=stock')
    const price = await screen.findByTestId('target-alert-price')
    await user.type(price, '80')
    await user.click(screen.getByTestId('target-alert-save'))

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'NBIS', side: 'buy', threshold: 80 }))
    expect(await screen.findByTestId('saved-alert-stock-NBIS-buy')).toHaveTextContent('Armed')
    expect(screen.queryByRole('heading', { name: 'New price alert' })).toBeNull()
  })
})
