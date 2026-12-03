const ART = {
  logo: { width: 1200, height: 331 },
  wordmark: { width: 1000, height: 237 },
  mark: { width: 512, height: 529 },
} as const

interface BrandImageProps {
  variant?: keyof typeof ART
  surface?: 'dark' | 'light'
  width: number
  className?: string
  alt?: string
}

export function BrandImage({ variant = 'logo', surface = 'dark', width, className, alt = 'Ticker Tracker' }: BrandImageProps) {
  const asset = variant === 'mark' ? 'brand-mark' : `${variant}-${surface}`
  const dimensions = ART[variant]
  return (
    <picture className={className} style={{ display: 'block', flexShrink: 0, width: className ? undefined : width, maxWidth: '100%' }}>
      <source srcSet={`/${asset}.webp`} type="image/webp" />
      <img src={`/${asset}.png`} alt={alt} width={width} height={Math.round(width * dimensions.height / dimensions.width)} style={{ display: 'block', width: '100%', height: 'auto' }} />
    </picture>
  )
}
