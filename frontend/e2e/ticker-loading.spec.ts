import { expect, test } from '@playwright/test'
import { AAPL_QUOTE, envelope } from './fixtures'

const bars = [
  { date: '2026-12-01', o: 100, h: 102, l: 98, c: 101, v: 1000 },
  { date: '2026-12-02', o: 101, h: 103, l: 100, c: 102, v: 1100 },
]

test('a ticker switch fetches the price immediately and skips collapsed watchlist histories', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 })
  const historyPaths: string[] = []
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const data = (value: unknown) => route.fulfill({ contentType: 'application/json', body: envelope(value) })
    if (pathname === '/api/auth/me') return route.fulfill({ json: { user: null } })
    if (pathname === '/api/search') return data([{ symbol: 'NBIS', description: 'Nebius Group' }])
    if (pathname === '/api/quotes') {
      const symbol = searchParams.get('syms') ?? ''
      return data({ quotes: { [symbol]: AAPL_QUOTE }, market_status: 'Market Open' })
    }
    if (pathname.startsWith('/api/history')) {
      historyPaths.push(pathname)
      return data(bars)
    }
    return route.fulfill({ status: 404, json: {} })
  })

  await page.goto('/ticker/ORCL')
  await expect(page.getByTestId('ticker-price-chart')).toBeVisible()
  await page.getByRole('button', { name: 'Search tickers' }).click()
  const search = page.getByRole('dialog', { name: 'Find a ticker' })
  await search.getByRole('combobox').fill('NBIS')
  const quoteStarted = page.waitForRequest((request) => {
    const { pathname, searchParams } = new URL(request.url())
    return pathname === '/api/quotes' && searchParams.get('syms') === 'NBIS'
  }, { timeout: 2000 })
  await search.getByText('NBIS', { exact: true }).click()
  await quoteStarted
  await expect(page.getByTestId('ticker-price-chart')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Chart timeframe' }).getByRole('button', { name: 'MAX' })).toBeInViewport()
  const main = page.getByRole('main')
  await expect.poll(() => main.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
  expect(historyPaths).toEqual(['/api/history/ORCL', '/api/history/NBIS'])
})

test('failed chart data shows Retry and can recover', async ({ page }) => {
  let recovered = false
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: null } })
    if (path === '/api/history/AAPL' && recovered) {
      return route.fulfill({ contentType: 'application/json', body: envelope(bars) })
    }
    return route.fulfill({ status: 503, json: {} })
  })
  await page.goto('/ticker/AAPL')
  const retry = page.getByTestId('ticker-history-retry')
  await expect(retry).toBeVisible()
  recovered = true
  await retry.click()
  await expect(page.getByTestId('ticker-price-chart')).toBeVisible()
})

test('a cold chart keeps trying through the provider cooldown', async ({ page }) => {
  let historyRequests = 0
  await page.clock.install()
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: null } })
    if (path === '/api/history/AAPL') {
      historyRequests++
      return historyRequests < 4
        ? route.fulfill({ json: { data: [], meta: { source: 'unavailable', stale: false, fetched_at: '' } } })
        : route.fulfill({ contentType: 'application/json', body: envelope(bars) })
    }
    return route.fulfill({ status: 503, json: {} })
  })
  await page.goto('/ticker/AAPL')
  const retry = page.getByTestId('ticker-history-retry')
  await expect(retry).toBeVisible()
  for (const [elapsed, attempts] of [[2100, 2], [5100, 3], [15100, 4]]) {
    await page.clock.fastForward(elapsed)
    await expect.poll(() => historyRequests).toBe(attempts)
    if (attempts < 4) await expect(retry).toBeVisible()
  }
  await expect(page.getByTestId('ticker-price-chart')).toBeVisible()
})
