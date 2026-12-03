import { type Page, type Locator, expect } from '@playwright/test'

export class MarketOverviewPage {
  constructor(private page: Page) {}

  async gotoOverview() {
    await this.page.goto('/market')
    await expect(this.page.getByRole('heading', { name: 'Market Overview' })).toBeVisible()
  }

  async gotoSectors() {
    await this.page.goto('/sectors')
    await expect(this.page.getByRole('heading', { name: 'Sector Performance' })).toBeVisible()
  }

  get sectorsMatrix(): Locator {
    return this.page.getByTestId('sectors-performance-matrix')
  }

  get sectorsDisclosure(): Locator {
    return this.page.getByText('Simulated data — live sector performance data coming soon', { exact: false })
  }
}
