import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import { answerHere } from './here'
import { tileAt } from './offlineArea'
import { isInside } from './here'
import { isPointInShade, makeBuilding, metersToDegrees, treesAsCaster, whatShades, withoutTrees } from './shadow'
import { zonedToUtc } from './time'
import { canopyPixel, isShadedByTrees, makeCanopy, tileBox } from './trees'

const LAT = 37.9838
const LON = 23.7275
const SIZE = 512
const TILE = tileAt(LAT, LON, 15)
const at = (east: number, north: number): Position => {
  const { dLon, dLat } = metersToDegrees(east, north, LAT)
  return [LON + dLon, LAT + dLat]
}
/** A square with one tree of `height`, 8 m wide, `south` metres south of the spot. */
function treeSouth(south: number, height: number) {
  const heights = new Uint8Array(SIZE * SIZE)
  const { px, py } = canopyPixel({ ...TILE, size: SIZE }, at(0, -south))
  for (let row = -2; row <= 2; row++) {
    for (let column = -2; column <= 2; column++) heights[(Math.floor(py) + row) * SIZE + Math.floor(px) + column] = height
  }
  return makeCanopy(TILE, SIZE, heights)
}
const sun = (altitude: number, bearingDeg = 180) => ({ altitudeRad: (altitude * Math.PI) / 180, bearingDeg })
const here = at(0, 0)

describe('isShadedByTrees', () => {
  it('shades when the line to the sun goes through the crown', () => {
    // 45 degrees: 8 m to the south the line is 8 m up, inside the crown of a 10 m tree.
    expect(isShadedByTrees(here, treeSouth(8, 10), sun(45))).toBe(true)
    expect(isShadedByTrees(here, treeSouth(30, 10), sun(45))).toBe(false)
    expect(isShadedByTrees(here, treeSouth(30, 10), sun(15))).toBe(true)
  })

  it('lets the sun in under the crown, from another side, and at night', () => {
    // A 20 m tree has its crown from 6 m up; a low sun passes below it.
    expect(isShadedByTrees(here, treeSouth(12, 20), sun(10))).toBe(false)
    expect(isShadedByTrees(here, treeSouth(8, 10), sun(45, 0))).toBe(false)
    expect(isShadedByTrees(here, treeSouth(8, 10), sun(-1))).toBe(false)
  })

  it('ignores hedges', () => {
    expect(isShadedByTrees(here, treeSouth(1, 2), sun(45))).toBe(false)
  })
})

describe('trees among the buildings', () => {
  const trees = treesAsCaster(treeSouth(8, 10))
  const wall = makeBuilding([at(-20, -30), at(20, -30), at(20, -20), at(-20, -20), at(-20, -30)], 40)

  it('say what is in the way, the building first', () => {
    expect(whatShades(here, [trees], sun(45))).toBe('tree')
    expect(whatShades(here, [trees, wall], sun(45))).toBe('building')
    expect(isPointInShade(here, withoutTrees([trees]), sun(45))).toBe(false)
  })

  it('are nothing one can stand inside of', () => {
    expect(isInside(here, [trees])).toBe(false)
  })

  it('name the tree that takes the sun', () => {
    const noon = zonedToUtc('2026-12-25', 12 * 60, 'Europe/Athens')
    const answer = answerHere(here, [treesAsCaster(treeSouth(12, 10))], noon, 'Europe/Athens')
    expect(answer).toMatchObject({ state: 'shade', shadedBy: 'tree' })
    expect(answerHere(here, [], noon, 'Europe/Athens').shadedBy).toBeUndefined()
  })
})

it('tileBox and canopyPixel agree', () => {
  const [west, south, east, north] = tileBox(TILE)
  const from = canopyPixel({ ...TILE, size: SIZE }, [west, north])
  const to = canopyPixel({ ...TILE, size: SIZE }, [east, south])
  expect([from.px, from.py, to.px, to.py].map((value) => Math.round(value * 1000) / 1000 + 0)).toEqual([0, 0, SIZE, SIZE])
  expect(from.metres).toBeCloseTo(1.88, 1)
})
