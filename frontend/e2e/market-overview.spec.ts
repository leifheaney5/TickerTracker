import { test, expect, type Page } from '@playwright/test'
import { envelope } from './fixtures'
import { MarketOverviewPage } from './pages/MarketOverviewPage'

function providerQuote(price: number, change_pct: number, volume = 0) {
  return {
    price, change_pct, volume, quote_source: 'yahoo', quote_stale: false,
    day_open: price, day_high: price, day_low: price, prev_close: price / (1 + change_pct / 100),
  }
}

async function mockBootstrap(page: Page, stockQuotes = true) {
  const quotes = stockQuotes ? {
    SPY: providerQuote(600, 0.5),
    QQQ: providerQuote(500, 0.65),
    DIA: providerQuote(400, -0.1),
    IWM: providerQuote(200, 0),
    AAPL: providerQuote(195, 2.1, 2_000_000),
    ORCL: providerQuote(120, 0, 3_000_000),
    XOM: providerQuote(105, -1.8),
    NVDA: { ...providerQuote(120, 99), quote_source: 'mock' },
    MSFT: { ...providerQuote(450, -99), quote_stale: true },
  } : {}

  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (pathname === '/api/auth/me') return route.fulfill({ json: { user: null } })
    if (pathname === '/api/auth/providers') return route.fulfill({ json: { google: false, apple: false } })
    if (pathname === '/api/quotes') {
      return route.fulfill({ contentType: 'application/json', body: envelope({ quotes, market_status: 'After-Hours' }) })
    }
    if (pathname === '/api/fng') {
      return route.fulfill({ contentType: 'application/json', body: envelope({ value: 62, label: 'Greed' }) })
    }
    if (pathname === '/api/news' && searchParams.has('market')) {
      return route.fulfill({ contentType: 'application/json', body: envelope([
        { headline: 'Market wraps up the session', source: 'Fixture Wire', datetime: 'Dec 2', url: 'https://example.com/markets', sentiment: 'Neutral', symbol: '' },
      ]) })
    }
    return route.fulfill({ status: 404, json: { error: 'No fixture data for this endpoint' } })
  })
}

test.describe('Market home', () => {
  test('shows labeled ETF prices, the stock sample, and market headlines', async ({ page }) => {
    await mockBootstrap(page)
    await new MarketOverviewPage(page).gotoOverview()
    const benchmarks = page.getByRole('region', { name: 'Benchmark ETFs' })
    for (const [symbol, name] of [['SPY', 'S&P 500'], ['QQQ', 'Nasdaq-100'], ['DIA', 'Dow Industrials'], ['IWM', 'Russell 2000']]) {
      const card = benchmarks.getByTestId(`market-benchmark-${symbol}`)
      await expect(card).toContainText(name)
      await expect(card).toContainText(`${symbol} · ETF`)
      await expect(card).toContainText(/\$[\d,.]+/)
    }
    await expect(page.getByText('3 of 26 tracked stocks quoted')).toBeVisible()
    await expect(page.getByTestId('market-headline-0')).toHaveAttribute('href', 'https://example.com/markets')
    await expect(page.getByTestId('market-crypto-sentiment')).toBeVisible()
    await expect(page.getByTestId('treemap-tile-NVDA')).toHaveCount(0)
    await expect(page.getByTestId('treemap-tile-MSFT')).toHaveCount(0)
  })

  test('switches between gainers, decliners, and reported volume', async ({ page }) => {
    await mockBootstrap(page)
    await new MarketOverviewPage(page).gotoOverview()
    await expect(page.getByTestId('market-mover-AAPL')).toBeVisible()
    await page.getByTestId('market-movers-losers').click()
    await expect(page.getByTestId('market-mover-XOM')).toBeVisible()
    await expect(page.getByTestId('market-mover-AAPL')).toHaveCount(0)
    await page.getByTestId('market-movers-mostActive').click()
    const volume = page.getByRole('table', { name: 'Most active' })
    await expect(volume.getByRole('row').nth(1)).toContainText('ORCL')
    await expect(page.getByText('Reported share volume · 2 of 3 quoted stocks')).toBeVisible()
  })

  test('filters the heatmap by sector and opens a ticker by keyboard', async ({ page }) => {
    await mockBootstrap(page)
    await new MarketOverviewPage(page).gotoOverview()
    await expect(page.getByTestId('treemap-tile-XOM')).toBeVisible()
    await page.getByTestId('home-heatmap-sector').selectOption('Technology')
    await expect(page.getByTestId('treemap-tile-XOM')).toHaveCount(0)
    await page.getByTestId('treemap-tile-AAPL').press('Enter')
    await expect(page).toHaveURL(/\/ticker\/AAPL$/)
    await expect(page.getByRole('button', { name: '＋ Compare stocks' })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('heading', { name: 'Market Overview' })).toBeVisible()
  })

  test('shrinks the populated heatmap when the viewport narrows', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockBootstrap(page)
    await new MarketOverviewPage(page).gotoOverview()
    const heatmap = page.getByTestId('treemap-svg')
    await expect(heatmap).toBeVisible()
    await expect.poll(async () => (await heatmap.boundingBox())?.width ?? 0).toBeGreaterThan(600)

    await page.setViewportSize({ width: 390, height: 820 })
    await expect.poll(async () => (await heatmap.boundingBox())?.width ?? Infinity).toBeLessThan(390)
    await expect.poll(() => page.getByTestId('market-home').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(page.getByTestId('treemap-tile-AAPL')).toBeVisible()
  })

  test('keeps unavailable quote data blank', async ({ page }) => {
    await mockBootstrap(page, false)
    await new MarketOverviewPage(page).gotoOverview()
    const heatmap = page.getByRole('region', { name: 'Stock heatmap' })
    await expect(heatmap.getByText('Stock quotes are temporarily unavailable.')).toBeVisible()
    await expect(heatmap.getByText('0 of 26 tracked stocks quoted')).toBeVisible()
    await expect(page.getByTestId('market-benchmark-SPY')).toContainText('—')
    await expect(page.getByTestId('treemap-svg')).toHaveCount(0)
  })
})

test.describe('Market Sectors (/sectors)', () => {
  test('blanks unavailable historical sector data and retains timeframe controls', async ({ page }) => {
    await mockBootstrap(page)
    const overview = new MarketOverviewPage(page)
    await overview.gotoSectors()
    await expect(overview.sectorsMatrix.getByText('—', { exact: true }).first()).toBeVisible()
    await expect(overview.sectorsDisclosure).toBeVisible()
    await expect(page.getByText('Energy', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Ranked ·', { exact: false })).toBeVisible()
    await expect(page.getByRole('button', { name: '1D' })).toBeVisible()
    await expect(page.getByRole('button', { name: '1M' })).toBeVisible()
  })
})
