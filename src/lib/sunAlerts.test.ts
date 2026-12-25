import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import type { Forecast } from './openMeteo'
import { metersToDegrees, type Building } from './shadow'
import { alertDays, isSureOf, longestSun, sunAlert, windowWords, type SunWindow } from './sunAlerts'
import { zonedToUtc } from './time'

const TZ = 'Europe/Athens'
const DAY = '2026-12-26'
const POINT: Position = [23.7275, 37.9838]
const clock = (hour: number, minute = 0, date = DAY) => zonedToUtc(date, hour * 60 + minute, TZ)
const day = { at: clock(9), date: DAY, from: 540 }

/** A tall block whose corners lie `west..east` and `south..north` metres from the point. */
function block(west: number, east: number, south: number, north: number): Building {
  const at = (x: number, y: number): Position => {
    const { dLon, dLat } = metersToDegrees(x, y, POINT[1])
    return [POINT[0] + dLon, POINT[1] + dLat]
  }
  const ring = [at(west, south), at(east, south), at(east, north), at(west, north), at(west, south)]
  return { ring, height: 40, minHeight: 0, bbox: [...at(west, south), ...at(east, north)] } as unknown as Building
}

const sky = (cloudCover: (hour: number) => number, rain = 0): Forecast => ({
  timezone: TZ,
  hours: Array.from({ length: 24 }, (_, hour) => ({
    time: `${DAY}T${String(hour).padStart(2, '0')}:00`,
    cloudCover: cloudCover(hour),
    temperature: 12,
    precipitationProbability: rain,
    precipitation: 0,
    directRadiation: null,
    shortwaveRadiation: null,
  })),
})

describe('alertDays', () => {
  it('starts today when the time is still to come, else tomorrow', () => {
    expect(alertDays(clock(8, 59), 540, 7, TZ).map(({ date }) => date)[0]).toBe(DAY)
    const after = alertDays(clock(9), 540, 7, TZ)
    expect(after[0]).toEqual({ at: clock(9, 0, '2026-12-27'), date: '2026-12-27', from: 540 })
    expect(after).toHaveLength(6)
  })

  it('is about the next day in the evening, also over midnight and the new year', () => {
    const days = alertDays(clock(0, 5, '2026-12-31'), 21 * 60, 7, TZ)
    expect(days[0]).toEqual({ at: clock(21, 0, '2026-12-31'), date: '2027-01-01', from: 480 })
    expect(days.at(-1)!.date).toBe('2027-01-06')
  })

  it('keeps the clock time when summer time begins', () => {
    const days = alertDays(clock(12, 0, '2027-03-27'), 540, 3, TZ)
    expect(days.map(({ at }) => at.toISOString())).toEqual(['2027-03-28T06:00:00.000Z', '2027-03-29T06:00:00.000Z'])
  })
})

describe('longestSun', () => {
  it('lasts until sunset on open ground', () => {
    const window = longestSun(POINT, [], day, null, TZ)!
    expect(window).toMatchObject({ from: 540, toSunset: true })
    expect(window.until).toBeGreaterThan(17 * 60)
    expect(windowWords(window, 540)).toBe('until sunset')
  })

  it('begins when a building in the south-east lets the sun through', () => {
    const window = longestSun(POINT, [block(5, 60, -60, 5)], day, null, TZ)!
    expect(window.from).toBeGreaterThan(660)
    expect(window.toSunset).toBe(true)
    const before = longestSun(POINT, [block(5, 60, -60, 5)], { ...day, from: window.from - 1 }, null, TZ)!
    expect(before.from).toBe(window.from)
  })

  it('ends when a building in the south-west takes it', () => {
    const window = longestSun(POINT, [block(-60, -5, -60, 5)], day, null, TZ)!
    expect(window.from).toBe(540)
    expect(window.toSunset).toBe(false)
    expect(window.until).toBeLessThan(15 * 60)
  })

  it('leaves out overcast and rainy hours', () => {
    expect(longestSun(POINT, [], day, sky((hour) => (hour >= 12 && hour < 14 ? 5 : 100)), TZ)).toEqual({
      from: 720, until: 840, toSunset: false,
    })
    expect(longestSun(POINT, [], day, sky(() => 100), TZ)).toBeNull()
    expect(longestSun(POINT, [], day, sky(() => 0, 80), TZ)).toBeNull()
  })

  it('is nothing in full shade, after sunset, or for less than half an hour', () => {
    const walls = [block(-60, 60, -60, -4), block(-60, -4, -60, 60), block(4, 60, -60, 60)]
    expect(longestSun(POINT, walls, day, null, TZ)).toBeNull()
    expect(longestSun(POINT, [], { ...day, from: 17 * 60 + 30 }, null, TZ)).toBeNull()
    expect(longestSun(POINT, [], { ...day, from: 16 * 60 + 50 }, null, TZ)).toBeNull()
  })
})

describe('sunAlert', () => {
  const sun = (from: number, until: number): SunWindow => ({ from, until, toSunset: false })
  const place = (name: string, window: SunWindow | null) => ({ favourite: { name }, window })

  it('names the day and the places, longest sun first', () => {
    expect(sunAlert(day, [place('Cafe', sun(730, 800)), place('Park', sun(540, 760)), place('Dark', null)], true)).toEqual({
      id: 20261226,
      at: day.at,
      title: 'Sun on Saturday',
      lines: ['Park: until 12:40', 'Cafe: 12:10 to 13:20'],
    })
  })

  it('is silent when no place gets sun', () => {
    expect(sunAlert(day, [place('Dark', null)], true)).toBeNull()
    expect(sunAlert(day, [], true)).toBeNull()
  })

  it('counts the rest and says when the sky is not sure', () => {
    const many = ['A', 'B', 'C', 'D', 'E'].map((name) => place(name, sun(600, 700)))
    expect(sunAlert(day, many, false)!.lines.slice(3)).toEqual(['And 2 more', 'If the sky is clear.'])
  })
})

describe('isSureOf', () => {
  it('trusts a fresh forecast for today and tomorrow only', () => {
    const fresh = sky(() => 0)
    expect(isSureOf('2026-12-26', clock(23, 0, '2026-12-25'), [fresh], TZ)).toBe(true)
    expect(isSureOf('2026-12-27', clock(23, 0, '2026-12-25'), [fresh], TZ)).toBe(false)
    expect(isSureOf(DAY, clock(8), [fresh, null], TZ)).toBe(false)
    expect(isSureOf(DAY, clock(8), [{ ...fresh, savedAt: '2026-12-20T08:00:00Z' }], TZ)).toBe(false)
  })
})
