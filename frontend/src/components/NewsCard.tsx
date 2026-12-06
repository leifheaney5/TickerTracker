import { useEffect, useState } from 'react'
import { useStore } from '../state/store'
import { FONT_SANS } from '../theme/tokens'
import type { NewsItem, Sentiment } from '../api/types'
import { NewsSourceLogo } from './NewsSourceLogo'

// News card — ported from the prototype template (lines 371-392). Per-symbol /
// Market toggle; each item shows source · timestamp, a sentiment pill, and the
// headline. Data from /api/news (Finnhub or mock).

const SENT_STYLE: Record<Sentiment, { bg: string; color: string }> = {
  Bullish: { bg: 'rgba(61,220,132,.12)', color: 'var(--up)' },
  Bearish: { bg: 'rgba(255,93,115,.12)', color: 'var(--down)' },
  Neutral: { bg: 'rgba(154,161,171,.12)', color: 'var(--tx2)' },
}

function timestampTitle(item: NewsItem): string | undefined {
  const fields = [
    item.published_at && `Published ${item.published_at}`,
    item.retrieved_at && `Retrieved ${item.retrieved_at}`,
  ].filter(Boolean)
  return fields.length ? fields.join('\n') : undefined
}

// Only allow http(s) URLs into the anchor href — blocks javascript:/data: XSS
// vectors from the (externally sourced) news URL field.
function safeHref(url: string): string | undefined {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? url : undefined
  } catch {
    return undefined
  }
}

export function NewsCard() {
  const selected = useStore((s) => s.selected)
  const news = useStore((s) => s.news)
  const newsLoaded = useStore((s) => s.newsLoaded)
  const newsStale = useStore((s) => s.newsStale)
  const loadNews = useStore((s) => s.loadNews)
  const [tab, setTab] = useState<'sym' | 'market'>('sym')

  useEffect(() => {
    if (tab === 'sym') loadNews(selected)
    else loadNews(undefined)
  }, [tab, selected, loadNews])

  const key = tab === 'sym' ? selected : 'MARKET'
  const items = news[key] || []
  const loaded = !!newsLoaded[key]

  const tabStyle = (active: boolean): React.CSSProperties => ({
    padding: '6px 11px', borderRadius: 7, border: 'none', cursor: 'pointer', fontFamily: FONT_SANS,
    fontSize: '12px', fontWeight: active ? 600 : 500,
    background: active ? 'var(--cardHi)' : 'transparent', color: active ? 'var(--tx)' : 'var(--tx3)',
  })

  return (
    <div style={{ width: 392, flex: '1 1 320px', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 16, padding: '18px 18px 10px', display: 'flex', flexDirection: 'column', minWidth: 300 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={{ fontSize: '13px', fontWeight: 700, letterSpacing: '-.01em', color: 'var(--tx)' }}>News</span>
        <div style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 9, background: 'var(--bg)' }}>
          <button onClick={() => setTab('sym')} style={tabStyle(tab === 'sym')}>{selected}</button>
          <button onClick={() => setTab('market')} style={tabStyle(tab === 'market')}>Market</button>
        </div>
      </div>
      {newsStale[key] && (
        <span role="status" style={{ padding: '4px 0 8px', color: 'var(--tx2)', fontSize: 11 }}>
          Showing cached news. The latest refresh failed.
        </span>
      )}
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {items.map((n, i) => {
          const ss = SENT_STYLE[n.sentiment]
          return (
            <a
              key={i}
              href={safeHref(n.url)}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '13px 4px', borderTop: '1px solid var(--line)', cursor: 'pointer', textDecoration: 'none' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '11px', color: 'var(--tx3)' }}><NewsSourceLogo source={n.source} url={n.url} /><span title={timestampTitle(n)}>{n.source} · {n.datetime}</span></span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '10.5px', fontWeight: 600, padding: '2px 8px', borderRadius: 20, background: ss.bg, color: ss.color }}>{n.sentiment}</span>
              </div>
              <span style={{ fontSize: '13px', lineHeight: 1.4, color: 'var(--tx)', textWrap: 'pretty' } as React.CSSProperties}>{n.headline}</span>
            </a>
          )
        })}
        {items.length === 0 && (
          <div style={{ padding: '24px 4px', color: 'var(--tx3)', fontSize: 12 }}>
            {loaded ? 'No recent news for this ticker.' : 'Loading news…'}
          </div>
        )}
      </div>
    </div>
  )
}
