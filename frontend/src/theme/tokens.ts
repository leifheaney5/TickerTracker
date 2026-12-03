// Dark and light palettes for interface controls, market direction, and charts.

export const COLORS = {
  bg: '#0b1016',
  panel: '#0f1115',
  card: '#14171c',
  cardHi: '#1a1e25',
  line: 'rgba(255,255,255,.07)',
  line2: 'rgba(255,255,255,.12)',
  tx: '#e9ebee',
  tx2: '#9aa1ab',
  tx3: '#7a8290', // was #5b626c (~3.0:1 on --card); #7a8290 ≈ 4.57:1 on #14171c — WCAG AA pass
  up: '#3ddc84',
  down: '#ff5d73',
  marketBadgeInk: '#0b1016',
  accent: '#9aa7ff',
  accentInk: '#141c27',
  danger: '#f6a4cf',
  chartSeries: '#dce6f7',
  warn: '#ffb347',
  warn2: '#ff9f43',
} as const

const LIGHT_COLORS = {
  bg: '#f7f8fa',
  panel: '#ffffff',
  card: '#ffffff',
  cardHi: '#f0f2f5',
  line: 'rgba(0,0,0,.08)',
  line2: 'rgba(0,0,0,.14)',
  tx: '#11151b',
  tx2: '#5b626c',
  tx3: '#8b93a0',
  up: '#087945',
  down: '#b92646',
  marketBadgeInk: '#ffffff',
  accent: '#414fc0',
  accentInk: '#ffffff',
  danger: '#9c345e',
  chartSeries: '#243453',
  warn: '#8c5416',
  warn2: '#a6611a',
} as const

export const THEMES = {
  dark: COLORS,
  light: LIGHT_COLORS,
} as const

// Compare-series palette (chart overlays), from cmpColors.
export const COMPARE_COLORS = ['#4f8cff', '#c6f24e', '#ff9f43', '#b794ff'] as const

// Index layer colors, from idxColors.
export const IDX_COLORS = {
  SPX: '#3ddc84', NDX: '#4f8cff', DJI: '#ffb347', RUT: '#b794ff', VIX: '#9aa1ab',
} as const

// Density presets driving --mpad/--gap/--lgap (balanced is the default).
export type Density = 'airy' | 'balanced' | 'dense'
export const DENSITY: Record<Density, { cpad: string; mpad: string; gap: string; lgap: string }> = {
  airy: { cpad: '15px 16px', mpad: '26px 32px', gap: '18px', lgap: '10px' },
  balanced: { cpad: '12px 14px', mpad: '22px 26px', gap: '16px', lgap: '8px' },
  dense: { cpad: '9px 12px', mpad: '16px 20px', gap: '12px', lgap: '6px' },
}

export const FONT_SANS = "'Sora',system-ui,sans-serif"
export const FONT_MONO = "'JetBrains Mono',monospace"

// Components consume these CSS custom properties from the app root.
export function rootCssVars(
  accent?: string,
  density: Density = 'balanced',
  theme: 'dark' | 'light' = 'dark',
) {
  const c = THEMES[theme]
  const d = DENSITY[density]
  return {
    '--bg': c.bg,
    '--panel': c.panel,
    '--card': c.card,
    '--cardHi': c.cardHi,
    '--line': c.line,
    '--line2': c.line2,
    '--tx': c.tx,
    '--tx2': c.tx2,
    '--tx3': c.tx3,
    '--up': c.up,
    '--down': c.down,
    '--marketBadgeInk': c.marketBadgeInk,
    '--upTint': 'color-mix(in srgb, var(--up) 12%, transparent)',
    '--downTint': 'color-mix(in srgb, var(--down) 12%, transparent)',
    '--accent': accent ?? c.accent,
    '--accentInk': c.accentInk,
    '--accentTint': 'color-mix(in srgb, var(--accent) 12%, transparent)',
    '--accentShadow': 'color-mix(in srgb, var(--accent) 24%, transparent)',
    '--danger': c.danger,
    '--chartSeries': c.chartSeries,
    '--warn': c.warn,
    '--warn2': c.warn2,
    '--mpad': d.mpad,
    '--gap': d.gap,
    '--lgap': d.lgap,
  } as React.CSSProperties
}
