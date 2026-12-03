import { test, expect } from '@playwright/test'
import { mockMarket } from './full-market-fixture'

test('Market Map filters the listed stocks by sector and exchange', async ({ page }) => {
  await mockMarket(page)
  await page.goto('/map')
  await expect(page.getByTestId('full-market-map-canvas')).toBeVisible()
  await expect(page.getByTestId('full-market-map-coverage')).toContainText('3,254')
  await page.getByTestId('full-market-map-sector').selectOption('Energy')
  await expect(page.getByTestId('market-directory-XOM')).toBeVisible()
  await expect(page.getByTestId('market-directory-AAPL')).toHaveCount(0)
  await page.getByTestId('market-view-exchange').selectOption('NASDAQ')
  await expect(page.getByTestId('market-directory-AAPL')).toBeVisible()
  await expect(page.getByTestId('market-directory-XOM')).toHaveCount(0)
})

test('selecting a stock tile on the canvas opens its chart', async ({ page }) => {
  await mockMarket(page)
  await page.goto('/map')
  await page.getByTestId('market-view-exchange').selectOption('AMEX')
  const canvas = page.getByTestId('full-market-map-canvas')
  await expect(page.getByTestId('full-market-map-coverage')).toContainText('1 of 1')
  await canvas.click()
  await expect(page).toHaveURL(/\/ticker\/ZZZZ$/)
})

test('the Crypto map remains available and opens the Crypto view', async ({ page }) => {
  await mockMarket(page)
  await page.goto('/map')
  await page.getByTestId('map-universe-crypto').click()
  await expect(page.getByTestId('full-market-map-sector')).toHaveCount(0)
  await page.getByTestId('treemap-tile-BTC').click()
  await expect(page).toHaveURL(/\/crypto$/)
})
