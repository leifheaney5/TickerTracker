import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { MarketViews } from '../MarketViews'
import { useStore } from '../../state/store'
import { api } from '../../api/client'

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'marketOverview').mockResolvedValue({
    data: {
      status: 'unconfigured', asOf: null, exchangeCoverage: [], sectors: [],
      breadth: { advancing: 0, declining: 0, flat: 0, total: 0, universeSize: 0 },
      gainers: [], losers: [], mostActive: [], volumeCoverage: 0,
    },
    source: 'unavailable', stale: false, fetchedAt: '',
  })
  vi.spyOn(api, 'marketMap').mockResolvedValue({
    data: { items: [], total: 0 }, source: 'unavailable', stale: false, fetchedAt: '',
  })
  vi.spyOn(api, 'marketStocks').mockResolvedValue({
    data: { items: [], total: 0, page: 1, limit: 50 }, source: 'unavailable', stale: false, fetchedAt: '',
  })
  useStore.setState({ crypto: null, loadFng: async () => {}, loadCrypto: async () => {} })
})

describe('MarketViews', () => {
  it('keeps synthetic tiles out of the stock map when the full feed is unconfigured', async () => {
    render(<MemoryRouter><MarketViews sub="map" /></MemoryRouter>)
    expect(await screen.findByText('Connect a full-market data feed to load the stock heatmap.')).toBeVisible()
    expect(screen.queryByTestId('full-market-map-canvas')).toBeNull()
  })

  it('switches to the existing Crypto map', async () => {
    render(<MemoryRouter><MarketViews sub="map" /></MemoryRouter>)
    await screen.findByText('Connect a full-market data feed to load the stock heatmap.')
    fireEvent.click(screen.getByTestId('map-universe-crypto'))
    expect(screen.getByRole('region', { name: 'Crypto heatmap' })).toBeVisible()
  })
})
