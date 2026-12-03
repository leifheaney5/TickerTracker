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
  it('shows the attributed Finviz All Stocks map when the native feed is unconfigured', async () => {
    render(<MemoryRouter><MarketViews sub="map" /></MemoryRouter>)
    const map = await screen.findByTitle('Finviz All Stocks heatmap')
    expect(map).toHaveAttribute('src', 'https://finviz.com/widgets/map?t=sec_all&st=d1&equal_size=false&theme=dark')
    expect(screen.getByRole('link', { name: 'Market map by FINVIZ' })).toHaveAttribute('href', 'https://finviz.com/map?t=sec_all&st=d1')
    expect(screen.queryByTestId('market-view-exchange')).toBeNull()
    expect(screen.queryByTestId('full-market-map-canvas')).toBeNull()
  })

  it('switches to the existing Crypto map', async () => {
    render(<MemoryRouter><MarketViews sub="map" /></MemoryRouter>)
    await screen.findByTitle('Finviz All Stocks heatmap')
    fireEvent.click(screen.getByTestId('map-universe-crypto'))
    expect(screen.getByRole('region', { name: 'Crypto heatmap' })).toBeVisible()
    expect(screen.queryByTitle('Finviz All Stocks heatmap')).toBeNull()
  })
})
