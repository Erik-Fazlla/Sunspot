import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import { daySun, hoursWords, stretchAt } from './daySun'
import { answerHere } from './here'
import { metersToDegrees, type Building } from './shadow'
import { zonedToUtc } from './time'

const TZ = 'Europe/Athens'
const DAY = '2026-12-26'
const POINT: Position = [23.7275, 37.9838]

function block(west: number, east: number, south: number, north: number): Building {
  const at = (x: number, y: number): Position => {
    const { dLon, dLat } = metersToDegrees(x, y, POINT[1])
    return [POINT[0] + dLon, POINT[1] + dLat]
  }
  const ring = [at(west, south), at(east, south), at(east, north), at(west, north), at(west, south)]
  return { ring, height: 40, minHeight: 0, bbox: [...at(west, south), ...at(east, north)] } as unknown as Building
}
/** Due south: shade around noon only. */
const south = [block(-15, 15, -60, -20)]

describe('daySun', () => {
  it('covers the whole day without gaps', () => {
    const day = daySun(POINT, south, DAY, TZ)!
    expect(day.stretches.map(({ state }) => state)).toEqual(['sun', 'shade', 'sun'])
    expect(day.stretches[0].from).toBe(day.rise)
    expect(day.stretches[1].from).toBe(day.stretches[0].until)
    expect(day.stretches[2]).toMatchObject({ from: day.stretches[1].until, until: day.set })
    expect(day.rise).toBeGreaterThan(7 * 60 + 35)
    expect(day.set).toBeLessThan(17 * 60 + 15)
    const [morning, , evening] = day.stretches
    expect(day.sunMinutes).toBe(morning.until - morning.from + evening.until - evening.from)
  })

  it('agrees to the minute with the answer for now', () => {
    const day = daySun(POINT, south, DAY, TZ)!
    for (const minutes of [510, 600, 720]) {
      const { state, until } = answerHere(POINT, south, zonedToUtc(DAY, minutes, TZ), TZ)
      expect(stretchAt(day, minutes)).toMatchObject({ state, until })
    }
  })

  it('is one stretch in the open', () => {
    const day = daySun(POINT, [], DAY, TZ)!
    expect(day.stretches).toHaveLength(1)
    expect(day.sunMinutes).toBe(day.set - day.rise)
  })

  it('is null in the polar night, and the whole day under the midnight sun', () => {
    expect(daySun([25, 71], [], DAY, 'Europe/Oslo')).toBeNull()
    expect(daySun([25, 71], [], '2026-06-21', 'Europe/Oslo')).toMatchObject({ rise: 0, set: 1440 })
  })
})

it('says how long in words', () => {
  expect([0, 45, 120, 200].map(hoursWords)).toEqual(['0 min', '45 min', '2 h', '3 h 20 min'])
})
