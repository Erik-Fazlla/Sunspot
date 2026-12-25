import { describe, expect, it } from 'vitest'
import { boxInTile } from './nearbyBuildings'

describe('boxInTile', () => {
  // Athens, in the tile it lies in at zoom 14.
  const lat = 37.98665
  const lon = 23.73465
  const id = { z: 14, x: Math.floor(((lon + 180) / 360) * 2 ** 14), y: 6323 }

  it('is centred on the spot, with the north at the top', () => {
    const [left, top, right, bottom] = boxInTile(id, 4096, lat, lon, 100)
    expect((left + right) / 2 / 4096).toBeCloseTo(((lon + 180) / 360) * 2 ** 14 - id.x, 4)
    expect(top).toBeLessThan(bottom)
    // A tile of this zoom is about 1928 m wide at this latitude.
    expect(((right - left) / 4096) * 1928).toBeCloseTo(200, -1)
    expect(((bottom - top) / 4096) * 1928).toBeCloseTo(200, -1)
  })

  it('lies outside a neighbouring tile that the spot is far from', () => {
    const [left] = boxInTile({ ...id, x: id.x - 2 }, 4096, lat, lon, 100)
    expect(left).toBeGreaterThan(4096)
  })
})
