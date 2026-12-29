import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import type { Sample, SampleState } from './analysis'
import { sunInWindow, timesBetween } from './sunWindow'
import type { HourWeather } from './weatherLabel'

const TZ = 'Europe/Athens'
const POINT: Position = [23.7275, 37.9838]
/** Cloud cover only, which makes the share of sun exactly what is left of it. */
const forecast = (cover: (hour: number) => number | null): HourWeather[] =>
  Array.from({ length: 24 }, (_, hour) => ({
    time: `2026-12-29T${String(hour).padStart(2, '0')}:00`,
    cloudCover: cover(hour),
    temperature: null,
    precipitationProbability: null,
    precipitation: null,
    directRadiation: null,
    shortwaveRadiation: null,
  }))
const steps = (from: number, until: number, stateAt: (minutes: number) => SampleState): Sample[] => {
  const samples: Sample[] = []
  for (let at = from; at < until; at += 5) samples.push({ minutes: at, duration: Math.min(5, until - at), state: stateAt(at) })
  return samples
}

describe('sunInWindow', () => {
  it('counts shade and clouds together, per hour and in all', () => {
    // 12:00 to 14:00, shade from 13:30; half the sun gets through before 13:00, all of it after.
    const samples = steps(720, 840, (at) => (at < 810 ? 'sun' : 'shade'))
    const sun = sunInWindow({ samples }, forecast((hour) => (hour < 13 ? 50 : 0)), POINT, TZ)
    expect(sun).toMatchObject({ minutes: 120, clearMinutes: 90 })
    expect(sun.fullMinutes).toBeCloseTo(60)
    expect(sun.share).toBeCloseTo(0.5)
    expect(sun.hours).toEqual([
      { hour: 12, share: 0.5, clear: 1 },
      { hour: 13, share: 0.5, clear: 0.5 },
    ])
  })

  it('splits a step that reaches over the hour', () => {
    const sun = sunInWindow({ samples: steps(778, 798, () => 'sun') }, forecast((hour) => (hour < 13 ? 100 : 0)), POINT, TZ)
    expect(sun.minutes).toBe(20)
    expect(sun.fullMinutes).toBeCloseTo(18)
    expect(sun.hours.map(({ share }) => Math.round(share * 100))).toEqual([0, 100])
  })

  it('counts the shade only when the forecast is missing, or misses a sunny hour', () => {
    const samples = steps(720, 840, (at) => (at < 780 ? 'sun' : 'shade'))
    for (const hours of [null, forecast((hour) => (hour === 12 ? null : 0))]) {
      expect(sunInWindow({ samples }, hours, POINT, TZ)).toMatchObject({ fullMinutes: null, share: 0.5 })
    }
    expect(sunInWindow({ samples }, forecast((hour) => (hour === 13 ? null : 0)), POINT, TZ).fullMinutes).toBeCloseTo(60)
  })

  it('has an answer for full shade', () => {
    const sun = sunInWindow({ samples: steps(720, 780, () => 'shade') }, forecast(() => 0), POINT, TZ)
    expect(sun).toMatchObject({ clearMinutes: 0, fullMinutes: 0, share: 0 })
  })
})

it('timesBetween gives half hours and the extra times once, in order', () => {
  expect(timesBetween(720, 840, [])).toEqual([750, 780, 810])
  expect(timesBetween(924, 1032, [1032, 924, 924, 990])).toEqual([924, 930, 960, 990, 1020, 1032])
  expect(timesBetween(1020, 1032, [1032])).toEqual([1032])
})
