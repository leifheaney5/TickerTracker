import { useStore } from '../state/store'
import { Skeleton } from '../components/Skeleton'

// 30-day sparkline with gradient fill — ported from the prototype's _spark.
// Draws real 30-day closes from the history loaded by the parent view.

interface SparkProps {
  symbol: string
  width?: number
  height?: number
}

export function Sparkline({ symbol, width = 80, height = 30 }: SparkProps) {
  const chg = useStore((s) => s.chg(symbol))
  // Prefer a loaded 1M/3M history tail.
  const hist = useStore((s) => s.history[`${symbol}:1M`] || s.history[`${symbol}:3M`])
  const unavailable = useStore((s) => s.historyMeta[`${symbol}:1M`]?.status === 'unavailable')

  if (!hist || !hist.length) {
    if (unavailable) return <span title="Trend unavailable" style={{ display: 'inline-block', width }}>—</span>
    return <Skeleton width={width} height={height} radius={4} />
  }
  const closes = hist.slice(-30).map((b) => b.c)

  const W = width
  const H = height
  const pad = 3
  const min = Math.min(...closes)
  const max = Math.max(...closes)
  const up = chg >= 0
  const col = up ? 'var(--up)' : 'var(--down)'
  const pts = closes.map((v, i) => [
    pad + (i / Math.max(1, closes.length - 1)) * (W - 2 * pad),
    H - pad - ((v - min) / (max - min || 1)) * (H - 2 * pad),
  ])
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')
  const area = d + ` L${pts[pts.length - 1][0].toFixed(1)} ${H} L${pts[0][0].toFixed(1)} ${H} Z`
  const id = `sg_${symbol}_${W}`

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: 'block' }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={col} stopOpacity={0.22} />
          <stop offset="100%" stopColor={col} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke={col} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
