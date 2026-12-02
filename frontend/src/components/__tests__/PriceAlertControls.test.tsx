import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type Result } from '../../api/client'
import type { PriceAlertSettings, TargetPriceAlert } from '../../api/types'
import { TargetAlertControls, WatchlistMoverControls } from '../PriceAlertControls'
import { TargetEditor } from '../TargetEditor'

const settings: PriceAlertSettings = {
  movers_threshold: null, movers_email: false, movers_discord: false, movers_push: false,
  email_available: true, discord_available: true, push_available: false,
}

const orcl = { symbol: 'ORCL', kind: 'stock' } as const
const sellAlert: TargetPriceAlert = {
  ...orcl, side: 'sell', threshold: 115, email: true, discord: true, push: false, triggered_at: null,
}

function result<T>(data: T): Result<T> {
  return { data, source: 'db', stale: false, fetchedAt: '' }
}

afterEach(() => vi.restoreAllMocks())

describe('price alert controls', () => {
  it('sets both delivery channels next to a saved target without resaving the watchlist', async () => {
    const user = userEvent.setup()
    const saveTargets = vi.fn()
    vi.spyOn(api, 'getPriceAlertSettings').mockResolvedValue(result(settings))
    vi.spyOn(api, 'getTargetPriceAlerts').mockResolvedValue(result([]))
    const saveAlert = vi.spyOn(api, 'putTargetPriceAlert').mockResolvedValue(result(sellAlert))

    render(<TargetEditor buyTarget={0} sellTarget={115} symbol="ORCL" alertAsset={orcl} onSave={saveTargets} onCancel={() => {}} />)
    await user.click(screen.getByTestId('target-editor-alerts'))
    await user.selectOptions(await screen.findByTestId('target-alert-side'), 'sell')
    expect(screen.getByTestId('target-alert-price')).toHaveValue(115)
    await user.click(screen.getByTestId('target-alert-discord'))
    await user.type(screen.getByTestId('target-alert-price'), '{Enter}')

    expect(await screen.findByText('Armed')).toBeInTheDocument()
    expect(saveAlert).toHaveBeenCalledWith({ ...orcl, side: 'sell', threshold: 115, email: true, discord: true, push: false, rearm: false })
    expect(saveTargets).not.toHaveBeenCalled()
  })

  it('re-arms and removes a triggered rule', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getPriceAlertSettings').mockResolvedValue(result(settings))
    vi.spyOn(api, 'getTargetPriceAlerts').mockResolvedValue(result([{ ...sellAlert, triggered_at: '2026-11-30T14:42:00Z' }]))
    const saveAlert = vi.spyOn(api, 'putTargetPriceAlert')
      .mockResolvedValueOnce(result(sellAlert))
      .mockResolvedValueOnce(result(null))

    render(<TargetEditor buyTarget={0} sellTarget={115} symbol="ORCL" alertAsset={orcl} onSave={() => {}} onCancel={() => {}} />)
    await user.click(screen.getByTestId('target-editor-alerts'))
    await user.selectOptions(await screen.findByTestId('target-alert-side'), 'sell')
    await user.click(screen.getByTestId('target-alert-rearm'))
    expect(await screen.findByText('Armed')).toBeInTheDocument()
    expect(saveAlert).toHaveBeenNthCalledWith(1, expect.objectContaining({ threshold: 115, rearm: true }))

    await user.click(screen.getByTestId('target-alert-remove'))
    expect(await screen.findByText('Target alert removed.')).toBeInTheDocument()
    expect(saveAlert).toHaveBeenNthCalledWith(2, expect.objectContaining({ side: 'sell', threshold: null }))
  })

  it('supports a browser-only price target', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getPriceAlertSettings').mockResolvedValue(result({
      ...settings, email_available: false, discord_available: false, push_available: true,
    }))
    vi.spyOn(api, 'getTargetPriceAlerts').mockResolvedValue(result([]))
    const channels = { email: false, discord: false, push: true }
    const saveAlert = vi.spyOn(api, 'putTargetPriceAlert').mockResolvedValue(result({ ...sellAlert, ...channels }))

    render(<TargetEditor buyTarget={0} sellTarget={115} symbol="ORCL" alertAsset={orcl} onSave={() => {}} onCancel={() => {}} />)
    await user.click(screen.getByTestId('target-editor-alerts'))
    expect(await screen.findByRole('checkbox', { name: 'Browser' })).toBeChecked()
    await user.click(screen.getByTestId('target-alert-save'))
    expect(await screen.findByText('Armed')).toBeInTheDocument()
    expect(saveAlert).toHaveBeenCalledWith({ ...orcl, side: 'sell', threshold: 115, ...channels, rearm: false })
  })

  it('uses the slider to enable mover alerts and saves an exact percentage above the slider range', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getPriceAlertSettings').mockResolvedValue(result(settings))
    const saveSettings = vi.spyOn(api, 'updatePriceAlertSettings')
      .mockResolvedValue(result({ ...settings, movers_threshold: 37.5, movers_discord: true }))

    render(<WatchlistMoverControls />)
    const slider = await screen.findByRole('slider', { name: 'Move threshold' })
    expect(screen.getByTestId('mover-alert-enabled')).not.toBeChecked()
    fireEvent.change(slider, { target: { value: '8.5' } })
    expect(screen.getByTestId('mover-alert-enabled')).toBeChecked()
    expect(screen.getByTestId('mover-alert-value')).toHaveTextContent('8.5%')
    expect(screen.getByTestId('mover-alert-discord')).toBeChecked()
    expect(screen.getByTestId('mover-alert-email')).not.toBeChecked()

    const exactPercentage = screen.getByRole('spinbutton', { name: 'Exact percentage' })
    await user.clear(exactPercentage)
    await user.click(screen.getByTestId('mover-alert-save'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a positive percentage.')
    expect(saveSettings).not.toHaveBeenCalled()

    await user.type(exactPercentage, '37.5')
    expect(slider).toHaveValue('25')
    expect(screen.getByTestId('mover-alert-value')).toHaveTextContent('37.5%')
    await user.click(screen.getByTestId('mover-alert-save'))
    await waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ movers_threshold: 37.5, movers_discord: true, movers_email: false, movers_push: false }))
    expect(await screen.findByText('Watchlist mover alerts saved.')).toBeInTheDocument()
  })

  it('keeps the saved mover summary visible until a preset is saved', async () => {
    const user = userEvent.setup()
    const saved = { ...settings, movers_threshold: 5, movers_email: true, movers_discord: true }
    vi.spyOn(api, 'getPriceAlertSettings').mockResolvedValue(result(saved))
    vi.spyOn(api, 'updatePriceAlertSettings').mockResolvedValue(result({ ...saved, movers_threshold: 10 }))

    render(<WatchlistMoverControls />)
    const summary = await screen.findByTestId('mover-alert-saved-summary')
    expect(summary).toHaveTextContent('Saved ±5% · All watchlists · Email + Discord')
    await user.click(screen.getByRole('button', { name: '10%' }))
    expect(screen.getByRole('slider')).toHaveValue('10')
    expect(screen.getByRole('button', { name: '10%' })).toHaveAttribute('aria-pressed', 'true')
    expect(summary).toHaveTextContent('Saved ±5%')
    await user.click(screen.getByTestId('mover-alert-save'))
    await waitFor(() => expect(summary).toHaveTextContent('Saved ±10%'))
  })

  it('previews a preselected rule and signals successful saves', async () => {
    const user = userEvent.setup()
    const onRuleSaved = vi.fn()
    vi.spyOn(api, 'getPriceAlertSettings').mockResolvedValue(result(settings))
    vi.spyOn(api, 'getTargetPriceAlerts').mockResolvedValue(result([sellAlert]))
    const save = vi.spyOn(api, 'putTargetPriceAlert').mockResolvedValue(result(sellAlert))

    render(<TargetAlertControls assets={[{ ...orcl, buy_target: 90, sell_target: 115 }]} initialSide="sell" onRuleSaved={onRuleSaved} />)
    expect(await screen.findByTestId('target-alert-side')).toHaveValue('sell')
    expect(screen.getByTestId('target-alert-preview')).toHaveTextContent('ORCL is at or above $115.00')
    await user.click(screen.getByTestId('target-alert-save'))
    await waitFor(() => expect(onRuleSaved).toHaveBeenCalledOnce())
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ side: 'sell', threshold: 115 }))
  })

  it('updates browser availability after enrollment and can save browser-only mover alerts', async () => {
    const user = userEvent.setup()
    const unavailable = { ...settings, email_available: false, discord_available: false }
    const enrolled = { ...unavailable, push_available: true }
    vi.spyOn(api, 'getPriceAlertSettings')
      .mockResolvedValueOnce(result(unavailable))
      .mockResolvedValue(result(enrolled))
    const save = vi.spyOn(api, 'updatePriceAlertSettings')
      .mockResolvedValue(result({ ...enrolled, movers_threshold: 5, movers_push: true }))

    const { rerender } = render(<WatchlistMoverControls pushSubscriptionActive={false} />)
    await user.click(await screen.findByTestId('mover-alert-enabled'))
    expect(screen.getByTestId('mover-alert-push')).toBeDisabled()
    rerender(<WatchlistMoverControls pushSubscriptionActive />)
    await waitFor(() => expect(screen.getByTestId('mover-alert-push')).toBeEnabled())

    await user.click(screen.getByRole('checkbox', { name: 'Browser' }))
    await user.click(screen.getByTestId('mover-alert-save'))
    expect(await screen.findByText('Watchlist mover alerts saved.')).toBeInTheDocument()
    expect(save).toHaveBeenCalledWith({ movers_threshold: 5, movers_email: false, movers_discord: false, movers_push: true })
  })
})
