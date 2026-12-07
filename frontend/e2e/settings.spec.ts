/**
 * Settings view tests — covers:
 * - Unauthenticated: sign-in prompt renders
 * - Authenticated: profile card, connected-accounts, notifications section render
 * - Security card: 2FA row and passkey row are visible
 * - Push notification toggle section is present
 * - 2FA Enable button: visible when server says 2FA is disabled
 * - Passkey section shows "Not available on this server" when endpoint 404s
 */

import { test, expect } from '@playwright/test'

// ── Fixture helpers ──────────────────────────────────────────────────────────

const envelope = (data: unknown) =>
  JSON.stringify({ data, meta: { source: 'test-mock', stale: false, fetched_at: '' } })

const MOCK_USER = {
  id: 1,
  email: 'test@example.com',
  name: 'Test User',
  email_verified: true,
}

const MOCK_SETTINGS = {
  live_updates: true,
  alert_notifs: true,
  news_digest: false,
  hide_balances: false,
  broker_connected: false,
  broker_name: '',
}

const MOCK_BILLING = {
  is_pro: false,
  usage: { watchlist: 2, alerts: 0, screens: 0 },
  limits: { watchlist: 15, alerts: 5, screens: 3 },
}

async function mockAnon(page: import('@playwright/test').Page) {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: null }) })
  )
  await page.route('**/api/auth/providers', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ google: false, apple: false }) })
  )
  await page.route('**/api/watchlist', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope([]) })
  )
  await page.route('**/api/watchlists', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope([]) })
  )
  await page.route('**/api/fng', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({ value: 50, label: 'Neutral' }) })
  )
  await page.route('**/api/quotes**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({ quotes: {}, market_status: 'Closed' }) })
  )
  await page.route('**/api/logos**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({}) })
  )
  await page.route('**/api/history/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope([]) })
  )
}

/** Single flat helper — no stacking — for authenticated settings tests. */
async function mockAuthed(page: import('@playwright/test').Page) {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: MOCK_USER }) })
  )
  await page.route('**/api/auth/providers', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ google: false, apple: false }) })
  )
  await page.route('**/api/watchlist', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope([]) })
  )
  await page.route('**/api/watchlists', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope([]) })
  )
  await page.route('**/api/fng', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({ value: 60, label: 'Greed' }) })
  )
  await page.route('**/api/quotes**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({ quotes: {}, market_status: 'Closed' }) })
  )
  await page.route('**/api/logos**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({}) })
  )
  await page.route('**/api/settings', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope(MOCK_SETTINGS) })
  )
  await page.route('**/api/price-alerts/settings', (route) => {
    const settings = { movers_threshold: null, movers_email: false, movers_discord: true, movers_push: false }
    const preferences = route.request().method() === 'PATCH' ? route.request().postDataJSON() : settings
    return route.fulfill({ status: 200, contentType: 'application/json', body: envelope({
      ...preferences, discord_available: true, email_available: false, push_available: false,
    }) })
  })
  await page.route('**/api/holdings', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope([]) })
  )
  await page.route('**/api/billing', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope(MOCK_BILLING) })
  )
  await page.route('**/api/history/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope([]) })
  )
  await page.route('**/api/ratings/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({ buy: 0, hold: 0, sell: 0, updatedAt: '' }) })
  )
  await page.route('**/api/pulse/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({}) })
  )
  await page.route('**/api/news**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope([]) })
  )
  await page.route('**/api/fundamentals/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope({}) })
  )
  await page.route('**/api/earnings**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope(null) })
  )
  // Security hooks — server-side feature flags
  await page.route('**/api/2fa/status', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: false }) })
  )
  await page.route('**/api/webauthn/status', (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not found' }) })
  )
  await page.route('**/api/push/vapid-public-key', (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not found' }) })
  )
  // Portfolio stubs (not used in Settings view, but loadMe triggers loadHoldings)
  await page.route('**/api/portfolio/pnl', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope(null) })
  )
  await page.route('**/api/portfolio/dividends', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope(null) })
  )
  await page.route('**/api/portfolio/benchmark**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: envelope(null) })
  )
}

// ── Suite ─────────────────────────────────────────────────────────────────────

test.describe('Settings view — unauthenticated', () => {
  test('shows sign-in prompt when not logged in', async ({ page }) => {
    await mockAnon(page)
    await page.goto('/settings')
    await expect(page.getByText('Settings')).toBeVisible()
    await expect(page.getByText(/create a free account or sign in/i)).toBeVisible()
    await expect(page.getByRole('button', { name: /sign in \/ sign up/i })).toBeVisible()
  })
})

test.describe('Settings view — authenticated', () => {
  test.beforeEach(async ({ page }) => {
    await mockAuthed(page)
  })

  test('enrolls the browser using the public push key response', async ({ page }) => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/test-subscription'
    const keys = { p256dh: 'test-p256dh', auth: 'test-auth' }
    await page.addInitScript(({ endpoint, keys }) => {
      Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
      Object.defineProperty(Notification, 'requestPermission', { value: async () => 'granted' })
      Object.defineProperty(PushManager.prototype, 'subscribe', {
        value: async () => ({ endpoint, toJSON: () => ({ endpoint, keys }) }),
      })
    }, { endpoint, keys })
    await page.route('**/api/push/vapid-public-key', (route) =>
      route.fulfill({ json: { key: 'B'.repeat(87) } }),
    )
    await page.route('**/api/push/subscribe', (route) =>
      route.fulfill({ contentType: 'application/json', body: envelope({ subscribed: true }) }),
    )

    await page.goto('/settings')
    const toggle = page.getByTestId('push-notif-toggle')
    await expect(toggle).toHaveAccessibleName('Enable browser notifications on this device')
    const enroll = page.waitForRequest('**/api/push/subscribe')
    await toggle.click()
    expect((await enroll).postDataJSON()).toEqual({ endpoint, keys })
    await expect(toggle).toHaveAccessibleName('Turn off browser notifications on this device')
  })

  test('profile card shows user email and verified status', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByText('test@example.com')).toBeVisible()
    await expect(page.getByText(/email verified/i)).toBeVisible()
  })

  test('notifications section renders with live updates and alert toggles', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByText('Notifications & data')).toBeVisible()
    await expect(page.getByText('Live price updates')).toBeVisible()
    await expect(page.getByText('Price alert notifications')).toBeVisible()
    const delivery = page.getByRole('region', { name: 'Alert delivery' })
    await expect(delivery.getByText('Discord', { exact: true })).toBeVisible()
    await expect(delivery.getByText('Connected', { exact: true })).toBeVisible()
    await expect(delivery.getByText('Browser', { exact: true })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Email digests' }).getByText('Daily market digest')).toBeVisible()
  })

  test('drags the watchlist threshold, adjusts it by keyboard, and saves the Discord alert', async ({ page }) => {
    await page.goto('/settings')
    const slider = page.getByRole('slider', { name: 'Move threshold' })
    await slider.press('Home')
    await slider.scrollIntoViewIfNeeded()
    const track = await slider.boundingBox()
    if (!track) throw new Error('The mover threshold track is not visible')
    const trackCenter = track.y + track.height / 2
    await page.mouse.move(track.x + 8, trackCenter)
    await page.mouse.down()
    await page.mouse.move(track.x + track.width / 2, trackCenter, { steps: 6 })
    await page.mouse.up()
    expect(Number(await slider.inputValue())).toBeGreaterThan(5)

    await slider.press('Home')
    await slider.press('ArrowRight')
    await expect(slider).toHaveValue('1')
    await expect(page.getByTestId('mover-alert-value')).toHaveText('1%')
    await expect(page.getByTestId('mover-alert-discord')).toBeChecked()
    await expect(page.getByTestId('mover-alert-email')).toBeDisabled()
    const request = page.waitForRequest((entry) => entry.url().endsWith('/api/price-alerts/settings') && entry.method() === 'PATCH')
    await page.getByTestId('mover-alert-save').click()
    expect((await request).postDataJSON()).toEqual({ movers_threshold: 1, movers_email: false, movers_discord: true, movers_push: false })
    await expect(page.getByText('Watchlist mover alerts saved.')).toBeVisible()
    await expect(page.getByTestId('mover-alert-saved-summary')).toHaveText('Saved ±1% · All watchlists · Discord')
  })

  test('privacy section renders hide balances toggle', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByText('Privacy & display')).toBeVisible()
    await expect(page.getByText('Hide balances')).toBeVisible()
  })

  test('Security card renders with 2FA and passkey sections', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByText('Security', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Two-factor authentication (TOTP)')).toBeVisible()
    await expect(page.getByText('Passkeys / biometric login')).toBeVisible()
  })

  test('passkey section shows "Not available on this server" when webauthn/status is 404', async ({ page }) => {
    // webauthn/status returns 404 → serverEnabled = false
    await page.goto('/settings')
    // The passkey-register button should NOT be attached (serverEnabled is false)
    await expect(page.getByTestId('passkey-register')).not.toBeAttached()
    // The "Not available on this server" text should be shown
    await expect(page.getByText('Not available on this server')).toBeVisible()
  })

  test('2FA Enable button visible when 2FA is disabled', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByTestId('2fa-enable-btn')).toBeVisible()
  })

  test('sign out button is visible', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByRole('button', { name: /sign out/i })).toBeVisible()
  })

  test('Plan & Billing section renders usage meters', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByText('Plan & Billing')).toBeVisible()
    await expect(page.getByText('Watchlist tickers')).toBeVisible()
    await expect(page.getByText('Active price alerts')).toBeVisible()
  })
})
