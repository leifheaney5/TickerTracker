import { test, expect } from '@playwright/test'
import { mockMarket } from './full-market-fixture'

test.describe('Market home', () => {
  test('shows market-wide breadth, benchmarks, and headlines', async ({ page }) => {
    await mockMarket(page)
    await page.goto('/')
    await expect(page).toHaveURL(/\/dashboard$/)
    const benchmarks = page.getByRole('region', { name: 'Benchmark ETFs' })
    for (const symbol of ['SPY', 'QQQ', 'DIA', 'IWM']) {
      const card = benchmarks.getByTestId(`market-benchmark-${symbol}`)
      await expect(card).toContainText(`${symbol} · ETF`)
      await expect(card).toContainText(/\$[\d,.]+/)
    }
    await expect(page.getByText('3,253 of 3,254 listed stocks quoted')).toBeVisible()
    await expect(page.getByTestId('full-market-map-coverage')).toContainText('3,254')
    await expect(page.getByTestId('market-headline-0')).toHaveAttribute('href', 'https://example.com/markets')
    await expect(page.getByTestId('market-crypto-sentiment')).toBeVisible()
  })

  test('ranks gainers, decliners, and reported volume', async ({ page }) => {
    await mockMarket(page)
    await page.goto('/market')
    await expect(page.getByTestId('market-mover-AAPL')).toBeVisible()
    await page.getByTestId('market-movers-losers').click()
    await expect(page.getByTestId('market-mover-XOM')).toBeVisible()
    await page.getByTestId('market-movers-mostActive').click()
    await expect(page.getByRole('table', { name: 'Most active' }).getByRole('row').nth(1)).toContainText('ORCL')
    await expect(page.getByTestId('market-mover-ZZZZ')).toHaveCount(0)
  })

  test('opens a ticker outside the first page and filters by exchange', async ({ page }) => {
    await mockMarket(page)
    await page.goto('/market')
    const directory = page.getByTestId('market-stock-directory')
    await expect(directory.getByText('3,254 listed stocks')).toBeVisible()
    await page.getByTestId('market-stocks-next').click()
    await expect(directory.getByText('Page 2 of 66')).toBeVisible()
    await page.getByTestId('market-stock-search').fill('TEST3200')
    await page.getByTestId('market-stock-search-submit').click()
    await directory.getByTestId('market-directory-TEST3200').click()
    await expect(page).toHaveURL(/\/ticker\/TEST3200$/)
    await page.goBack()
    await page.getByTestId('market-exchange').selectOption('AMEX')
    await expect(directory.getByTestId('market-directory-ZZZZ')).toBeVisible()
    await expect(directory.getByTestId('market-directory-AAPL')).toHaveCount(0)
    await expect(page.getByText('0 of 1 listed stocks quoted')).toBeVisible()
  })

  test('shrinks a populated market map when the viewport narrows', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockMarket(page)
    await page.goto('/market')
    const heatmap = page.getByTestId('full-market-map-canvas')
    await expect(heatmap).toBeVisible()
    await expect.poll(async () => (await heatmap.boundingBox())?.width ?? 0).toBeGreaterThan(600)
    await page.setViewportSize({ width: 390, height: 820 })
    await expect.poll(async () => (await heatmap.boundingBox())?.width ?? Infinity).toBeLessThan(390)
    await expect.poll(() => page.getByTestId('market-home').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  })

  test('embeds All Stocks and labels sample statistics when the native feed is absent', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockMarket(page, true)
    await page.route('https://finviz.com/widgets/map?**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>All Stocks map fixture</h1>' }))
    await page.goto('/')
    const map = page.getByTestId('finviz-market-map')
    await expect(map.contentFrame().getByRole('heading', { name: 'All Stocks map fixture' })).toBeVisible()
    await expect(map).toHaveAttribute('src', /[?&]t=sec_all[&]/)
    await expect.poll(async () => (await map.boundingBox())?.width ?? 0).toBeGreaterThan(1000)
    await page.setViewportSize({ width: 390, height: 820 })
    await expect.poll(async () => (await map.boundingBox())?.width ?? Infinity).toBeLessThan(390)
    await expect.poll(() => page.getByTestId('market-home').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(page.getByText('Breadth, movers, and sector figures below cover a 26-stock sample.')).toBeVisible()
    await expect(page.getByText('1 of 26 sample stocks quoted')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Market breadth' })).toHaveCount(0)
    await expect(page.getByTestId('full-market-map-canvas')).toHaveCount(0)
    await expect(page.getByTestId('market-stock-directory')).toHaveCount(0)
  })

  test('reuses the verified Home snapshot on a return visit', async ({ page }) => {
    await mockMarket(page)
    let requests = 0
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/market/home-quotes') requests++
    })
    await page.goto('/market')
    await expect(page.getByTestId('market-benchmark-SPY')).toContainText(/\$[\d,.]+/)
    await page.getByTestId('market-nav-sectors').click()
    await expect(page).toHaveURL(/\/sectors$/)
    await page.getByTestId('market-nav-market').click()
    await expect(page.getByTestId('market-benchmark-SPY')).toContainText(/\$[\d,.]+/)
    expect(requests).toBe(1)
  })
})

test('Sectors uses actual coverage and daily moves', async ({ page }) => {
  await mockMarket(page)
  await page.goto('/sectors')
  const table = page.getByTestId('market-sector-performance')
  await expect(table.getByRole('row', { name: /Technology/ })).toContainText('3,252')
  await page.getByTestId('market-view-exchange').selectOption('NYSE')
  await expect(table.getByRole('row', { name: /Energy/ })).toContainText('-1.80%')
})
