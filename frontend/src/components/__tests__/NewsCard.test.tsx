import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NewsCard } from '../NewsCard'
import { useStore } from '../../state/store'

beforeEach(() => {
  useStore.setState({
    selected: 'AAPL',
    news: {},
    newsLoaded: {},
    newsStale: {},
    loadNews: vi.fn(),
  } as any)
})

describe('NewsCard', () => {
  it('renders headlines when news items are present', () => {
    useStore.setState({
      selected: 'AAPL',
      news: {
        AAPL: [
          {
            headline: 'Apple soars',
            source: 'Reuters',
            datetime: 'Dec 1',
            url: 'https://example.com',
            sentiment: 'Bullish',
          },
        ],
      },
      newsLoaded: { AAPL: true },
      newsStale: {},
      loadNews: vi.fn(),
    } as any)

    render(<NewsCard />)
    expect(screen.getByText('Apple soars')).toBeInTheDocument()
    expect(screen.getByText('Bullish')).toBeInTheDocument()
  })

  it('shows Loading news… when not yet loaded', () => {
    useStore.setState({
      selected: 'AAPL',
      news: {},
      newsLoaded: {},
      newsStale: {},
      loadNews: vi.fn(),
    } as any)

    render(<NewsCard />)
    expect(screen.getByText('Loading news…')).toBeInTheDocument()
  })

  it('shows No recent news message when loaded but empty', () => {
    useStore.setState({
      selected: 'AAPL',
      news: { AAPL: [] },
      newsLoaded: { AAPL: true },
      newsStale: {},
      loadNews: vi.fn(),
    } as any)

    render(<NewsCard />)
    expect(screen.getByText('No recent news for this ticker.')).toBeInTheDocument()
  })

  it('labels cached headlines when the latest provider refresh failed', () => {
    useStore.setState({
      selected: 'AAPL',
      news: { AAPL: [{
        headline: 'Apple results', source: 'Reuters', datetime: '4h', url: 'https://example.com',
        sentiment: 'Bullish', published_at: '2026-11-15T12:00:00Z', retrieved_at: '2026-11-15T12:01:00Z',
      }] },
      newsLoaded: { AAPL: true },
      newsStale: { AAPL: true },
      loadNews: vi.fn(),
    } as any)

    render(<NewsCard />)
    expect(screen.getByRole('status')).toHaveTextContent('Showing cached news')
    expect(screen.getByText('Reuters · 4h')).toHaveAttribute(
      'title', 'Published 2026-11-15T12:00:00Z\nRetrieved 2026-11-15T12:01:00Z',
    )
  })
})
