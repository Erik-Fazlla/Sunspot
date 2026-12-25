import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import { answerHere, minutesInTz, openGround } from './here'
import { isPointInShade, makeBuilding, metersToDegrees, pointInRing, type Ring } from './shadow'
import { getSunPosition } from './sun'
import { zonedToUtc } from './time'

const ATHENS = { lat: 37.9838, lon: 23.7275 }
const TZ = 'Europe/Athens'
const DAY = '2026-12-25'

function at(east: number, north: number): Position {
  const { dLon, dLat } = metersToDegrees(east, north, ATHENS.lat)
  return [ATHENS.lon + dLon, ATHENS.lat + dLat]
}
const rect = (w: number, s: number, e: number, n: number): Ring => [at(w, s), at(e, s), at(e, n), at(w, n), at(w, s)]
const moment = (hour: number, minute = 0) => zonedToUtc(DAY, hour * 60 + minute, TZ)
const here = at(0, 0)
const shadedAt = (minutes: number, buildings: ReturnType<typeof makeBuilding>[]) =>
  isPointInShade(here, buildings, getSunPosition(zonedToUtc(DAY, minutes, TZ), ATHENS.lat, ATHENS.lon))

describe('minutesInTz', () => {
  it('reads the clock of the place, not of the device or UTC', () => {
    expect(minutesInTz(moment(14, 7), TZ)).toBe(14 * 60 + 7)
    expect(minutesInTz(moment(0, 0), TZ)).toBe(0)
    expect(minutesInTz(moment(23, 59), TZ)).toBe(1439)
  })
})

describe('answerHere', () => {
  it('keeps the sun until sunset on open ground', () => {
    const answer = answerHere(here, [], moment(14), TZ)
    expect(answer).toMatchObject({ state: 'sun', until: null, sunSide: null, sunset: '17:12', nearEdge: false })
  })

  it('says to the minute when a building takes the sun, and from which side', () => {
    // A block to the south-west: the winter afternoon sun goes behind it.
    const block = [makeBuilding(rect(-60, -40, -25, -5), 20)]
    const answer = answerHere(here, block, moment(13), TZ)
    expect(answer.state).toBe('sun')
    expect(answer.sunSide).toBe('SW')
    expect(shadedAt(answer.until! - 1, block)).toBe(false)
    expect(shadedAt(answer.until!, block)).toBe(true)
  })

  it('says when the sun comes back', () => {
    // A tower due south shades the spot around noon only.
    const tower = [makeBuilding(rect(-6, -30, 6, -15), 40)]
    const answer = answerHere(here, tower, moment(12, 20), TZ)
    expect(answer.state).toBe('shade')
    expect(shadedAt(answer.until! - 1, tower)).toBe(true)
    expect(shadedAt(answer.until!, tower)).toBe(false)
  })

  it('has no change to report when the shade lasts until sunset', () => {
    const wall = [makeBuilding(rect(-400, -30, 400, -5), 60)]
    expect(answerHere(here, wall, moment(12), TZ)).toMatchObject({ state: 'shade', until: null })
  })

  it('gives the next sunrise at night: today’s before dawn, tomorrow’s after sunset', () => {
    expect(answerHere(here, [], moment(3), TZ)).toMatchObject({ state: 'night', sunrise: '07:40' })
    expect(answerHere(here, [], moment(23, 59), TZ)).toMatchObject({ state: 'night', until: null })
    expect(answerHere(here, [], moment(23, 59), TZ).sunrise).toMatch(/^07:(39|40)$/)
  })

  it('warns when a few steps would change the answer', () => {
    // North side of a long wall at noon: the shadow's edge runs east-west.
    const wall = [makeBuilding(rect(-400, -60, 400, -50), 10)]
    const edge = [0, 2, 4, 6, 8, 10, 12].map((north) => at(0, -50 + north * 2))
    const states = edge.map((point) => answerHere(point, wall, moment(12, 25), TZ))
    const flip = states.findIndex(({ state }, i) => i > 0 && state !== states[i - 1].state)
    expect(flip).toBeGreaterThan(0)
    expect(states[flip].nearEdge).toBe(true)
    expect(answerHere(at(0, 200), wall, moment(12, 25), TZ).nearEdge).toBe(false)
  })
})

describe('openGround', () => {
  const house = makeBuilding(rect(-5, -20, 20, 20), 12)

  it('leaves a point outside every building alone', () => {
    expect(openGround(at(-10, 0), [house])).toEqual({ point: at(-10, 0), moved: false })
  })

  it('moves a point inside a building to the nearest side', () => {
    const { point, moved } = openGround(here, [house])
    expect(moved).toBe(true)
    expect(pointInRing(point, house.ring)).toBe(false)
    expect(point[0]).toBeLessThan(at(-4.9, 0)[0])
    expect(point[0]).toBeGreaterThan(at(-7, 0)[0])
  })

  it('does not step into the house next door', () => {
    const next = makeBuilding(rect(-30, -20, -5, 20), 12)
    const { point, moved } = openGround(here, [house, next])
    expect(moved).toBe(true)
    expect(pointInRing(point, house.ring) || pointInRing(point, next.ring)).toBe(false)
  })
})
