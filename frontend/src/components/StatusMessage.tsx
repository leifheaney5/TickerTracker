import type { CSSProperties, ReactNode } from 'react'

type Tone = 'success' | 'warning' | 'error'

const tones = {
  success: { icon: '✓', color: 'var(--tx)' },
  warning: { icon: '⚠︎', color: 'var(--warn)' },
  error: { icon: '!', color: 'var(--danger)' },
} as const

export function StatusIcon({ tone }: { tone: Tone }) {
  return <span aria-hidden="true" style={{ marginInlineEnd: '0.35em', fontWeight: 800 }}>{tones[tone].icon}</span>
}

export function StatusMessage({ tone, announce, style, children }: {
  tone: Tone
  announce?: boolean
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <span role={announce ? (tone === 'error' ? 'alert' : 'status') : undefined} style={{ ...style, color: tones[tone].color }}>
      <StatusIcon tone={tone} /><span>{children}</span>
    </span>
  )
}
