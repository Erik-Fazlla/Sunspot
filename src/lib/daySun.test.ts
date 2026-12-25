import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import { cloudNote, cloudWords, daySun, hoursWords, stretchAt, sunShare, sunThroughClouds } from './daySun'
import { answerHere, type HereAnswer } from './here'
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

describe('sunThroughClouds', () => {
  const hours = (cover: (hour: number) => number | null) =>
    Array.from({ length: 24 }, (_, hour) => ({
      time: `${DAY}T${String(hour).padStart(2, '0')}:00`,
      cloudCover: cover(hour),
      temperature: null,
      precipitationProbability: null,
      precipitation: null,
      directRadiation: null,
      shortwaveRadiation: null,
    }))
  const day = { rise: 480, set: 1020, sunMinutes: 120, stretches: [
    { from: 480, until: 570, state: 'sun' as const },
    { from: 570, until: 990, state: 'shade' as const },
    { from: 990, until: 1020, state: 'sun' as const },
  ] }

  it('counts only the hours in the sun, by their minutes', () => {
    // 60 min clear, 30 min overcast, 30 min half; clouds in the shade do not matter.
    const cover = (hour: number) => ({ 8: 0, 9: 100, 16: 50 })[hour] ?? 100
    expect(sunThroughClouds(day, hours(cover), POINT, TZ)).toBeCloseTo((60 + 0 + 15) / 120)
  })

  it('is unknown without sun or without a forecast', () => {
    expect(sunThroughClouds(day, hours((hour) => (hour === 9 ? null : 0)), POINT, TZ)).toBeNull()
    expect(sunThroughClouds(day, [], POINT, TZ)).toBeNull()
    expect(sunThroughClouds({ ...day, stretches: [], sunMinutes: 0 }, hours(() => 0), POINT, TZ)).toBeNull()
  })

  it('for one place runs from arriving until its sun ends, or sunset', () => {
    const at = zonedToUtc(DAY, 930, TZ)
    const cover = hours((hour) => (hour === 15 ? 0 : 100))
    const sun = { state: 'sun', until: 990, sunset: '17:00' } as unknown as HereAnswer
    expect(sunShare(sun, at, cover, POINT, TZ)).toBeCloseTo(30 / 60)
    expect(sunShare({ ...sun, until: null }, at, cover, POINT, TZ)).toBeCloseTo(30 / 90)
    expect(sunShare({ ...sun, state: 'shade' }, at, cover, POINT, TZ)).toBeNull()
    expect([1, 0.38, 0.01].map(cloudNote)).toEqual(['Clear sky', 'Clouds let 40% through', 'Thick cloud'])
  })

  it('is put in words, to the nearest 5%', () => {
    expect(cloudWords(0.38)).toBe('Clouds let about 40% of it through')
    expect(cloudWords(0.02)).toMatch(/almost none/)
    expect(cloudWords(1, '10:00')).toBe('At 10:00 the sky is clear')
  })
})

it('says how long in words', () => {
  expect([0, 45, 120, 200].map(hoursWords)).toEqual(['0 min', '45 min', '2 h', '3 h 20 min'])
})
