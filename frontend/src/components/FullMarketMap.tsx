import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { MarketMapResponse, MarketOverviewResponse } from '../api/types'
import { heatColor, squarify, type TreemapBounds } from '../charts/Treemap'
import { capStr, pct } from '../lib/format'
import './full-market-map.css'

type MapStock = MarketMapResponse['items'][number]
type MapState = MarketOverviewResponse['status'] | 'loading'
type StockTile = TreemapBounds & { stock: MapStock }
type SectorTile = TreemapBounds & { name: string; labelHeight: number; stocks: StockTile[] }

interface FullMarketMapProps {
  items: MarketMapResponse['items']
  total: number
  onSelect: (symbol: string) => void
  state: MapState
  compact?: boolean
  sector?: string
  onSectorChange?: (sector: string | undefined) => void
}

const UNQUOTED_COLOR = '#252933'
const scaleColor = 'linear-gradient(90deg, ' + [heatColor(-3.2), heatColor(0), heatColor(3.2)].join(', ') + ')'

function groupBySector(items: MapStock[]) {
  const sectors = new Map<string, { name: string; value: number; items: MapStock[] }>()
  for (const stock of items) {
    if (!Number.isFinite(stock.market_cap) || stock.market_cap <= 0) continue
    const name = stock.sector || 'Unclassified'
    const sector = sectors.get(name) ?? { name, value: 0, items: [] }
    sector.items.push(stock)
    sector.value += stock.market_cap
    sectors.set(name, sector)
  }
  return sectors
}

function sectorTiles(
  groups: { name: string; value: number; items: MapStock[] }[],
  width: number,
  height: number,
): SectorTile[] {
  return squarify(groups, 0, 0, width, height).map((sector) => {
    const { name, x, y, w, h } = sector
    const gap = w >= 24 && h >= 24 ? 1 : 0
    const labelHeight = w >= 58 && h >= 57 ? 20 : 0
    const stocks = squarify(
      sector.items.map((stock) => ({ stock, value: stock.market_cap })),
      x + gap,
      y + gap + labelHeight,
      w - 2 * gap,
      h - 2 * gap - labelHeight,
    )
    return { name, x, y, w, h, labelHeight, stocks }
  })
}

function paintMap(ctx: CanvasRenderingContext2D, tiles: SectorTile[]) {
  for (const sector of tiles) {
    if (sector.labelHeight > 0) {
      ctx.fillStyle = '#101319'
      ctx.fillRect(sector.x, sector.y, sector.w, sector.labelHeight)
      ctx.fillStyle = '#ecedf1'
      ctx.font = '600 10px Sora, sans-serif'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(sector.name, sector.x + 6, sector.y + sector.labelHeight / 2, sector.w - 12)
    }

    for (const { x, y, w, h, stock } of sector.stocks) {
      if (w <= 0 || h <= 0) continue
      ctx.fillStyle = stock.change_pct === null ? UNQUOTED_COLOR : heatColor(stock.change_pct)
      const gap = w >= 4 && h >= 4 ? 0.6 : 0
      ctx.fillRect(x, y, w - gap, h - gap)
      if (w < 28 || h < 16) continue

      const withChange = h >= 34 && w >= 43 && stock.change_pct !== null
      ctx.fillStyle = '#fff'
      ctx.font = '700 ' + Math.min(14, Math.floor(h / 2)) + 'px Sora, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(stock.symbol, x + w / 2, y + h / 2 - (withChange ? 7 : 0), w - 5)
      if (withChange && stock.change_pct !== null) {
        ctx.font = '10px "JetBrains Mono", monospace'
        ctx.fillText(pct(stock.change_pct), x + w / 2, y + h / 2 + 8, w - 5)
      }
    }
  }
}

function contains(bounds: TreemapBounds, x: number, y: number) {
  return x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.w && y < bounds.y + bounds.h
}

function StockMapCanvas({
  groups,
  onSelect,
}: {
  groups: { name: string; value: number; items: MapStock[] }[]
  onSelect: (symbol: string) => void
}) {
  const plotRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null)

  useEffect(() => {
    const plot = plotRef.current
    if (!plot) return
    const measure = () => {
      const { width, height } = plot.getBoundingClientRect()
      setSize((previous) => previous.width === width && previous.height === height ? previous : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(plot)
    return () => observer.disconnect()
  }, [])

  const tiles = useMemo(() => sectorTiles(groups, size.width, size.height), [groups, size])
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || size.width <= 0 || size.height <= 0) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const density = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(size.width * density)
    canvas.height = Math.round(size.height * density)
    ctx.setTransform(density, 0, 0, density, 0, 0)
    paintMap(ctx, tiles)
  }, [tiles, size])

  const findStock = (event: MouseEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    const group = tiles.find((tile) => contains(tile, x, y))
    return group?.stocks.find((tile) => contains(tile, x, y))?.stock
  }

  const selected = hoveredSymbol ? groups.flatMap(({ items }) => items).find(({ symbol }) => symbol === hoveredSymbol) : undefined
  return (
    <>
      <div className="full-market-map-plot" ref={plotRef}>
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Stock heatmap grouped by sector. Use the stock directory to navigate to individual stocks by keyboard."
          data-testid="full-market-map-canvas"
          onPointerMove={(event) => setHoveredSymbol(findStock(event)?.symbol ?? null)}
          onPointerLeave={() => setHoveredSymbol(null)}
          onClick={(event) => {
            const stock = findStock(event)
            if (stock) onSelect(stock.symbol)
          }}
        />
      </div>
      <div className="full-market-map-detail" aria-hidden="true">
        {selected
          ? <>{selected.symbol} · {selected.sector || 'Unclassified'} · {capStr(selected.market_cap)} cap · {selected.change_pct === null ? 'Quote unavailable' : pct(selected.change_pct)}</>
          : 'Point to a stock for details or select it to open its chart.'}
      </div>
    </>
  )
}

export function FullMarketMap({
  items, total, onSelect, state, compact = false, sector, onSectorChange,
}: FullMarketMapProps) {
  const headingId = useId()
  const [ownSector, setOwnSector] = useState<string>()
  const sectors = useMemo(() => groupBySector(items), [items])
  const selectedSector = onSectorChange ? sector : ownSector
  const activeSector = selectedSector && sectors.has(selectedSector) ? selectedSector : undefined
  const groups = useMemo(() => {
    const group = activeSector ? sectors.get(activeSector) : undefined
    return group ? [group] : [...sectors.values()]
  }, [sectors, activeSector])
  const names = [...sectors.keys()].sort((a, b) => a.localeCompare(b))
  const count = groups.reduce((sum, group) => sum + group.items.length, 0)
  const emptyMessage = state === 'loading' ? 'Loading the full-market heatmap…'
    : state === 'unconfigured' ? 'Connect a full-market data feed to load the stock heatmap.'
    : state === 'unavailable' ? 'The full-market heatmap is temporarily unavailable.'
    : 'No market caps are available for this view.'

  return (
    <section className={compact ? 'full-market-map full-market-map--compact' : 'full-market-map'} aria-labelledby={headingId}>
      <header className="full-market-map-heading">
        <div>
          <h2 id={headingId}>Stock heatmap</h2>
          <p>Grouped by sector and sized by market cap.</p>
        </div>
        {names.length > 0 && (
          <label>
            <span>Sector</span>
            <select
              data-testid="full-market-map-sector"
              value={activeSector ?? ''}
              onChange={(event) => {
                const value = event.target.value || undefined
                if (onSectorChange) onSectorChange(value)
                else setOwnSector(value)
              }}
            >
              <option value="">All sectors</option>
              {names.map((name) => <option value={name} key={name}>{name}</option>)}
            </select>
          </label>
        )}
      </header>
      {state === 'partial' && <p className="full-market-map-status" role="status">Some market data is missing from this snapshot.</p>}
      {count > 0 ? (
        <>
          <StockMapCanvas key={activeSector ?? ''} groups={groups} onSelect={onSelect} />
          <div className="full-market-map-footer">
            <span data-testid="full-market-map-coverage">
              {activeSector ? count.toLocaleString() + ' stocks with a market cap in ' + activeSector
                : count.toLocaleString() + ' of ' + total.toLocaleString() + ' listed stocks have a market cap'}
            </span>
            <div className="full-market-map-legend" aria-label="Daily move heatmap scale">
              <span>−3.2%</span>
              <div className="full-market-map-scale" aria-hidden="true" style={{ background: scaleColor }} />
              <span>+3.2%</span>
              <span className="full-market-map-unquoted"><i aria-hidden="true" style={{ background: UNQUOTED_COLOR }} />Quote unavailable</span>
            </div>
          </div>
        </>
      ) : <p className="full-market-map-empty" role="status">{emptyMessage}</p>}
    </section>
  )
}
