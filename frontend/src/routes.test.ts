import { describe, it, expect } from 'vitest'
import { VIEW_TO_PATH, PATH_TO_VIEW, pathForView, viewForPath, tickerForPath, initialViewForLocation } from './routes'

describe('routes', () => {
  it('VIEW_TO_PATH and PATH_TO_VIEW are inverse for every view', () => {
    for (const [view, path] of Object.entries(VIEW_TO_PATH)) {
      expect(PATH_TO_VIEW[path]).toBe(view)
      expect(pathForView(view)).toBe(path)
      expect(viewForPath(path)).toBe(view)
    }
  })

  it('pathForView falls back to /dashboard for unknown views', () => {
    expect(pathForView('nonsense')).toBe('/dashboard')
  })

  it('resolves Home, the market alias, and ticker charts before the first render', () => {
    expect(initialViewForLocation('/')).toBe('market')
    expect(initialViewForLocation('/dashboard')).toBe('market')
    expect(initialViewForLocation('/market')).toBe('market')
    expect(pathForView('dashboard', 'BRK.B')).toBe('/ticker/BRK.B')
    expect(pathForView('market')).toBe('/dashboard')
    expect(initialViewForLocation('/crypto')).toBe('crypto')
    expect(initialViewForLocation('/ticker/NVDA')).toBe('dashboard')
    expect(initialViewForLocation('/unknown')).toBe('market')
  })

  it('viewForPath returns null for non-view paths', () => {
    expect(viewForPath('/')).toBeNull()
    expect(viewForPath('/ticker/NVDA')).toBeNull()
    expect(viewForPath('/nope')).toBeNull()
  })

  it('tickerForPath parses and validates /ticker/:sym', () => {
    expect(tickerForPath('/ticker/NVDA')).toBe('NVDA')
    expect(tickerForPath('/ticker/aapl')).toBe('AAPL') // uppercased
    expect(tickerForPath('/ticker/BRK.B')).toBe('BRK.B')
    expect(tickerForPath('/ticker/')).toBeNull()
    expect(tickerForPath('/dashboard')).toBeNull()
    expect(tickerForPath('/ticker/<script>')).toBeNull()
    expect(tickerForPath('/ticker/%zz')).toBeNull()
  })
})
