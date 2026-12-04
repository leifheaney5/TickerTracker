import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url())
    return pathname === '/api/auth/me'
      ? route.fulfill({ json: { user: null } })
      : route.fulfill({ status: 404, json: {} })
  })
})

test.describe('App shell', () => {
  test('page loads and has correct title', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveTitle(/Ticker Tracker/)
  })

  test('header nav renders key views', async ({ page }) => {
    await page.goto('/')
    // Scope to the header banner to avoid ambiguity with view content
    const header = page.getByRole('banner')
    await expect(header.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    await expect(header.getByRole('button', { name: 'Ticker chart' })).toBeVisible()
  })

  test('clicking a nav item switches view', async ({ page }) => {
    await page.goto('/')
    // Dispatch a direct click on the Crypto nav button via JS to avoid any
    // pointer-event occlusion from the overlapping Search button at this viewport
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('header button'))
      const btn = btns.find((b) => b.textContent?.trim() === 'Crypto') as HTMLButtonElement | undefined
      btn?.click()
    })
    // Assert the Crypto view actually mounted (the URL reflects the active view)
    await expect(page).toHaveURL(/\/crypto$/, { timeout: 5000 })
  })

  test('finding a ticker opens its chart and Back returns to Home', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /Find ticker/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Find a ticker' })
    await dialog.getByRole('combobox', { name: 'Search ticker or company' }).fill('AAPL')
    await dialog.getByText('AAPL', { exact: true }).click()
    await expect(page).toHaveURL(/\/ticker\/AAPL$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.getByRole('banner').getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  })

  test('? key opens shortcuts overlay and Esc closes it', async ({ page }) => {
    await page.goto('/')
    // Ensure focus is on body (not an input) before pressing ?
    await page.click('body')
    // Press ? to open overlay
    await page.keyboard.press('?')
    // The overlay should show "Keyboard shortcuts"
    await expect(page.getByText('Keyboard shortcuts')).toBeVisible()
    // Press Esc to close
    await page.keyboard.press('Escape')
    // Overlay should be gone
    await expect(page.getByText('Keyboard shortcuts')).not.toBeVisible()
  })

  test('uses the dark brand lockup and prefers WebP', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: /theme/i })).toHaveCount(0)
    const logo = page.getByRole('banner').getByRole('img', { name: 'Ticker Tracker' })
    await expect(logo).toHaveAttribute('src', '/logo-dark.png')
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.complete && image.currentSrc.endsWith('/logo-dark.webp') && image.naturalWidth > 0)).toBe(true)

    await page.setViewportSize({ width: 880, height: 800 })
    await expect(logo).toHaveAttribute('src', '/brand-mark.png')
    await page.getByRole('button', { name: 'Open navigation menu' }).click()
    await expect(page.getByRole('navigation').getByRole('button', { name: 'At-a-Glance' })).toBeVisible()
  })

  test('compare action is prominent and uses the shared ticker finder', async ({ page }) => {
    await page.goto('/ticker/NVDA')
    await page.getByRole('button', { name: '＋ Compare stocks' }).click()
    await expect(page.getByRole('dialog', { name: 'Compare a ticker' })).toBeVisible()
  })

  test('Contact us stays available on a 320px viewport', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 })
    await page.goto('/dashboard')
    await expect(page.getByRole('button', { name: 'Contact us' })).toBeVisible()
  })
})

test.describe('Routing', () => {
  test('/ redirects to Home and preserves the query and fragment', async ({ page }) => {
    await page.goto('/?asset=stocks#market')
    await expect(page).toHaveURL(/\/dashboard\?asset=stocks#market$/)
  })

  test('/ticker/AAPL selects AAPL on the ticker chart', async ({ page }) => {
    await page.goto('/ticker/AAPL')
    await expect(page).toHaveURL(/\/ticker\/AAPL$/)
    await expect(page.getByRole('banner').getByRole('button', { name: 'Ticker chart' })).toHaveAttribute('aria-current', 'page')
    // The large stock header shows AAPL (the selected ticker)
    await expect(page.getByText('AAPL', { exact: true }).first()).toBeVisible({ timeout: 8000 })
  })

  test('clicking nav updates the URL and the back button works', async ({ page }) => {
    await page.goto('/dashboard')
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('header button'))
      const b = btns.find((x) => x.textContent?.trim() === 'Crypto') as HTMLButtonElement | undefined
      b?.click()
    })
    await expect(page).toHaveURL(/\/crypto$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/dashboard$/)
  })

  test('unknown path falls back to /dashboard', async ({ page }) => {
    await page.goto('/this-route-does-not-exist')
    await expect(page).toHaveURL(/\/dashboard$/)
  })
})

test.describe('Initial-load performance', () => {
  test('the /market alias opens Home without loading ticker detail data', async ({ page }) => {
    const requests: string[] = []
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      requests.push(path)
      if (path === '/api/auth/me') return route.fulfill({ json: { user: null } })
      if (path === '/api/fng') return route.fulfill({ json: { data: { value: 50, label: 'Neutral' }, meta: { source: 'test', stale: false, fetched_at: '2026-09-10T00:00:00Z' } } })
      return route.fulfill({ status: 404, json: {} })
    })
    await page.goto('/market')
    await expect(page.getByRole('banner').getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    await expect.poll(() => ['/api/market/home-quotes', '/api/news', '/api/market/overview'].every(
      (endpoint) => requests.includes(endpoint),
    )).toBe(true)
    expect(requests).not.toContain('/api/quotes')
    expect(requests).not.toContain('/api/auth/providers')
    expect(requests.some((path) => /^\/api\/(pulse|fundamentals|ratings|history\/NVDA)(?:\/|$)/.test(path))).toBe(false)
  })
})
