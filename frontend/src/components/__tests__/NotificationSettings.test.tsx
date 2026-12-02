import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DigestSchedules, NotificationDelivery } from '../NotificationSettings'

afterEach(() => vi.useRealTimers())

describe('notification settings', () => {
  it.each([
    ['2026-03-08T16:00:00Z', '2026-03-08T21:00:00.000Z', '2026-03-09T13:00:00.000Z'],
    ['2026-11-01T16:00:00Z', '2026-11-01T22:00:00.000Z', '2026-11-02T13:00:00.000Z'],
  ])('shows the correct daily and weekly slots at %s', (now, daily, weekly) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(now))
    const { container } = render(<DigestSchedules daily weekly isPro emailVerified onToggle={vi.fn()} onUpgrade={vi.fn()} />)
    expect([...container.querySelectorAll('time')].map((time) => time.dateTime)).toEqual([daily, weekly])
  })

  it('provides a device action for Browser and account guidance for Discord', () => {
    const toggle = vi.fn()
    render(<NotificationDelivery emailVerified settings={{
      movers_threshold: null, movers_email: false, movers_discord: false,
      email_available: true, email_delivery_ready: true, discord_available: false,
    }} push={{ isSupported: true, isConfigured: true, isLoading: false, isSubscribed: false, permissionState: 'default', busy: false, error: null, toggle }} />)

    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(screen.getByTestId('discord-delivery-help')).toHaveAttribute('href', expect.stringContaining('mailto:'))
    fireEvent.click(screen.getByRole('button', { name: 'Enable browser notifications on this device' }))
    expect(toggle).toHaveBeenCalledOnce()
  })
})
