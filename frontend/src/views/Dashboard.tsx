import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useStore } from '../state/store'
import { Watchlist } from '../components/Watchlist'
import { StockHeader } from '../components/StockHeader'
import { PulseWhy } from '../components/PulseWhy'
import { ChartControls } from '../components/ChartControls'
import { StockChart } from '../charts/StockChart'
import { KeyStats } from '../components/KeyStats'
import { NewsCard } from '../components/NewsCard'
import { DueDiligence } from '../components/DueDiligence'
import { useIsMobile } from '../hooks/useIsMobile'

// The display cache can back off a failed provider refresh for 15 seconds.
const TICKER_RETRY_DELAYS = [2000, 5000, 15000]

// Dashboard view — the hero. Sidebar watchlist + main research column:
// movers ribbon, stock header, chart controls + interactive chart, key stats,
// news, and due-diligence. Loads data for the selected symbol on change.
function NearViewport({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const anchor = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (!enabled || visible) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setVisible(true)
    }, { rootMargin: '180px 0px' })
    if (anchor.current) observer.observe(anchor.current)
    return () => observer.disconnect()
  }, [enabled, visible])
  return <div ref={anchor} style={{ minHeight: 1 }}>{enabled && visible ? children : null}</div>
}

export function Dashboard() {
  const selected = useStore((s) => s.selected)
  const timeframe = useStore((s) => s.timeframe)
  const loadHistory = useStore((s) => s.loadHistory)
  const loadTickerQuote = useStore((s) => s.loadTickerQuote)
  const loadFundamentalsBatch = useStore((s) => s.loadFundamentalsBatch)
  const quoteSettled = useStore((s) => Boolean(s.quotes[selected] || s.quoteMeta[selected]?.checkedAt))
  const chartSettled = useStore((s) => Boolean(s.history[`${selected}:${timeframe}`]?.length) ||
    Boolean(s.historyMeta[`${selected}:${timeframe}`]?.checkedAt))
  const coreReady = quoteSettled && chartSettled
  const isMobile = useIsMobile()

  useEffect(() => {
    let cancelled = false
    let retryTimer: number | undefined
    const request = async (attempt: number) => {
      await loadHistory(selected, timeframe, attempt > 0)
      const meta = useStore.getState().historyMeta[`${selected}:${timeframe}`]
      const delay = TICKER_RETRY_DELAYS[attempt]
      if (!cancelled && delay !== undefined && !document.hidden &&
        (meta?.status === 'unavailable' || meta?.stale)) {
        retryTimer = window.setTimeout(() => void request(attempt + 1), delay)
      }
    }
    void request(0)
    return () => { cancelled = true; window.clearTimeout(retryTimer) }
  }, [selected, timeframe, loadHistory])

  useEffect(() => {
    let cancelled = false
    let retryTimer: number | undefined
    const request = async (attempt: number) => {
      await loadTickerQuote(selected, true)
      const meta = useStore.getState().quoteMeta[selected]
      const delay = TICKER_RETRY_DELAYS[attempt]
      if (!cancelled && delay !== undefined && !document.hidden &&
        (meta?.status === 'unavailable' || meta?.stale)) {
        retryTimer = window.setTimeout(() => void request(attempt + 1), delay)
      }
    }
    void request(0)
    const refresh = () => { if (!document.hidden) void loadTickerQuote(selected) }
    const poll = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      cancelled = true
      window.clearTimeout(retryTimer)
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [selected, loadTickerQuote])

  useEffect(() => {
    if (!coreReady) return
    const timer = window.setTimeout(() => void loadFundamentalsBatch([selected]), 250)
    return () => window.clearTimeout(timer)
  }, [coreReady, selected, loadFundamentalsBatch])

  return (
    // On mobile: stack vertically (Watchlist collapses, main goes full-width).
    // On desktop: side-by-side flex ROW as before.
    <div style={{ flex: 1, display: 'flex', flexDirection: isMobile ? 'column' : 'row', minHeight: 0, overflow: isMobile ? 'auto' : undefined }}>
      <Watchlist ready={coreReady} />
      <main style={{ flex: 1, minWidth: 0, overflowY: isMobile ? undefined : 'auto', padding: isMobile ? '14px 14px' : 'var(--mpad,22px 26px)', display: 'flex', flexDirection: 'column', gap: 'var(--gap,16px)' }}>
        <StockHeader showPulse={coreReady} />
        <ChartControls />
        <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 16, padding: 8, flex: '0 0 auto' }}>
          <StockChart />
        </div>
        <NearViewport enabled={coreReady}>
          <PulseWhy />
          <div style={{ display: 'flex', gap: 'var(--gap,16px)', alignItems: 'stretch', flexWrap: 'wrap', flex: '0 0 auto' }}>
            <KeyStats />
            <NewsCard />
          </div>
        </NearViewport>
        <NearViewport enabled={coreReady}><DueDiligence /></NearViewport>
      </main>
    </div>
  )
}
