// Shade from trees. A square of tree heights travels in the list of buildings
// as one caster with a `canopy`, so everything that asks about shade counts it.

import type { Position } from 'geojson'
import { MAX_SHADOW_LENGTH_M } from './constants'
import type { BBox } from './shadow'
import type { SunPosition } from './sun'

export interface Canopy {
  /** The map tile the square covers. */
  z: number
  x: number
  y: number
  /** Pixels per side. */
  size: number
  /** Metres of tree above the ground, row by row from the north-west. */
  heights: Uint8Array
  tallest: number
}

/** Lower than this is a hedge, or noise in the data. */
export const MIN_TREE_M = 3
/** The sun passes below the crown, past the trunk, up to this share of the height. */
export const TRUNK_SHARE = 0.3
/** Less leaf than this in the way is a gap at a tree's edge, not shade. */
const MIN_LEAVES_M = 2
const EARTH_M = 40_075_016.686

/** A spot in the pixels of a square, and how many metres one pixel is there. */
export function canopyPixel({ z, x, y, size }: Omit<Canopy, 'heights' | 'tallest'>, [lon, lat]: Position) {
  const world = 2 ** z
  const rad = (lat * Math.PI) / 180
  return {
    px: (((lon + 180) / 360) * world - x) * size,
    py: (((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * world - y) * size,
    metres: (EARTH_M * Math.cos(rad)) / (world * size),
  }
}

export function tileBox({ z, x, y }: Pick<Canopy, 'z' | 'x' | 'y'>): BBox {
  const world = 2 ** z
  const lat = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / world))) * 180) / Math.PI
  return [(x / world) * 360 - 180, lat(y + 1), ((x + 1) / world) * 360 - 180, lat(y)]
}

export function makeCanopy(tile: Pick<Canopy, 'z' | 'x' | 'y'>, size: number, heights: Uint8Array): Canopy {
  let tallest = 0
  for (const height of heights) if (height > tallest) tallest = height
  return { ...tile, size, heights, tallest }
}

/** Follow the line from a spot on the ground to the sun: does it pass through leaves? */
export function isShadedByTrees(point: Position, canopy: Canopy, sun: Pick<SunPosition, 'altitudeRad' | 'bearingDeg'>): boolean {
  if (sun.altitudeRad <= 0 || canopy.tallest < MIN_TREE_M) return false
  const { px, py, metres } = canopyPixel(canopy, point)
  const { size, heights } = canopy
  const climb = Math.tan(sun.altitudeRad)
  // Half a pixel at a time.
  const step = metres / 2
  const reach = Math.min(canopy.tallest / climb, MAX_SHADOW_LENGTH_M)
  const bearing = (sun.bearingDeg * Math.PI) / 180
  const [dx, dy] = [Math.sin(bearing) / metres, -Math.cos(bearing) / metres]
  const endX = px + dx * reach
  const endY = py + dy * reach
  if (Math.max(px, endX) < 0 || Math.min(px, endX) >= size || Math.max(py, endY) < 0 || Math.min(py, endY) >= size) return false
  // Along the slanted line, not along the ground.
  const length = step / Math.cos(sun.altitudeRad)
  let leaves = 0
  for (let along = 0; along <= reach; along += step) {
    const column = Math.floor(px + dx * along)
    const row = Math.floor(py + dy * along)
    if (column < 0 || row < 0 || column >= size || row >= size) continue
    const height = heights[row * size + column]
    const above = along * climb
    if (height < MIN_TREE_M || above > height || above < height * TRUNK_SHARE) continue
    leaves += length
    if (leaves >= MIN_LEAVES_M) return true
  }
  return false
}
