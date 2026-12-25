import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import { answerHere } from './here'
import { metersToDegrees, type Building } from './shadow'
import { formatMinutes, zonedToUtc } from './time'
import { widgetPlan, widgetSteps, WIDGET_PLACES } from './widgetPlan'

const TZ = 'Europe/Athens'
const POINT: Position = [23.7275, 37.9838]
const clock = (date: string, hour: number, minute = 0) => zonedToUtc(date, hour * 60 + minute, TZ)

function block(west: number, east: number, south: number, north: number): Building {
  const at = (x: number, y: number): Position => {
    const { dLon, dLat } = metersToDegrees(x, y, POINT[1])
    return [POINT[0] + dLon, POINT[1] + dLat]
  }
  const ring = [at(west, south), at(east, south), at(east, north), at(west, north), at(west, south)]
  return { ring, height: 40, minHeight: 0, bbox: [...at(west, south), ...at(east, north)] } as unknown as Building
}

/** Stands in the south-west: takes the afternoon sun. */
const afternoon = [block(-60, -5, -60, -5)]
/** On every side but the north. */
const courtyard = [block(-40, 40, -30, -3), block(-30, -3, -40, 40), block(3, 30, -40, 40)]

const at = (steps: { at: number; text: string }[], when: Date) => steps.filter((step) => step.at <= when.getTime()).at(-1)?.text

describe('widgetSteps', () => {
  it('says what the app says at every moment of the day', async () => {
    const { steps } = await widgetSteps(POINT, afternoon, clock('2026-12-26', 9), 2, TZ)
    for (const minutes of [540, 600, 720, 780, 840, 900, 960]) {
      const now = clock('2026-12-26', 0, minutes)
      const { state, until } = answerHere(POINT, afternoon, now, TZ)
      const end = until === null ? 'sunset' : formatMinutes(until)
      expect(at(steps, now)).toBe(`${state === 'sun' ? 'Sun' : 'Shade'} until ${end}`)
    }
  })

  it('starts now, moves forward and changes at every step', async () => {
    const now = clock('2026-12-26', 14, 7)
    const { steps, end } = await widgetSteps(POINT, afternoon, now, 7, TZ)
    expect(steps[0].at).toBe(now.getTime())
    steps.slice(1).forEach((step, i) => {
      expect(step.at).toBeGreaterThan(steps[i].at)
      expect(step.text).not.toBe(steps[i].text)
    })
    expect(steps.at(-1)!.at).toBeLessThan(end)
    expect(end).toBe(clock('2027-01-02', 0).getTime())
  })

  it('turns "tomorrow" into today at midnight, also over the new year', async () => {
    const { steps } = await widgetSteps(POINT, [], clock('2026-12-31', 15), 7, TZ)
    expect(at(steps, clock('2026-12-31', 15))).toBe('Sun until sunset')
    expect(at(steps, clock('2026-12-31', 23, 59))).toMatch(/^Sun tomorrow from 07:4\d$/)
    expect(at(steps, clock('2027-01-01', 0))).toMatch(/^Sun today from 07:4\d$/)
    expect(at(steps, clock('2027-01-01', 12))).toBe('Sun until sunset')
  })

  it('opened before dawn, speaks of today', async () => {
    const { steps } = await widgetSteps(POINT, [], clock('2026-12-26', 3), 1, TZ)
    expect(steps[0]).toMatchObject({ state: 'night', text: expect.stringMatching(/^Sun today from 07:/) })
  })

  it('says so when a place gets no sun', async () => {
    const { steps } = await widgetSteps(POINT, courtyard, clock('2026-12-26', 3), 2, TZ)
    expect([...new Set(steps.map(({ text }) => text))]).toEqual(['No sun today', 'Shade until sunset', 'No sun tomorrow'])
  })

  it('knows about the morning after the last day', async () => {
    const { steps } = await widgetSteps(POINT, [], clock('2026-12-26', 12), 1, TZ)
    expect(steps.at(-1)!.text).toMatch(/^Sun tomorrow from 07:/)
  })

  it('holds when the clocks change', async () => {
    const { steps } = await widgetSteps(POINT, [], clock('2027-03-27', 12), 3, TZ)
    expect(at(steps, clock('2027-03-28', 1))).toMatch(/^Sun today from 07:/)
    expect(at(steps, clock('2027-03-28', 12))).toBe('Sun until sunset')
  })
})

describe('clouds in widgetSteps', () => {
  const hours = (date: string, cover: (hour: number) => number) =>
    Array.from({ length: 24 }, (_, hour) => ({
      time: `${date}T${String(hour).padStart(2, '0')}:00`,
      cloudCover: cover(hour),
      temperature: null,
      precipitationProbability: null,
      precipitation: null,
      directRadiation: null,
      shortwaveRadiation: null,
    }))
  const noteAt = (steps: { at: number; note?: string }[], when: Date) =>
    steps.filter((step) => step.at <= when.getTime()).at(-1)?.note

  it('counts the hours still to come, at night the whole coming day', async () => {
    const forecasts = new Map([
      ['2026-12-26', hours('2026-12-26', (hour) => (hour < 14 ? 100 : 0))],
      ['2026-12-27', hours('2026-12-27', () => 80)],
    ])
    const { steps } = await widgetSteps(POINT, [], clock('2026-12-26', 12), 7, TZ, forecasts)
    // Two overcast hours, then a little over three clear ones.
    expect(noteAt(steps, clock('2026-12-26', 12))).toBe('60% sun')
    expect(noteAt(steps, clock('2026-12-26', 14, 30))).toBe('100% sun')
    expect(noteAt(steps, clock('2026-12-26', 20))).toBe('20% sun')
    expect(noteAt(steps, clock('2026-12-27', 0, 30))).toBe('20% sun')
    expect(noteAt(steps, clock('2026-12-27', 12))).toBe('20% sun')
    // No forecast for the day after.
    expect(noteAt(steps, clock('2026-12-27', 20))).toBeUndefined()
    expect(noteAt(steps, clock('2026-12-28', 12))).toBeUndefined()
    steps.slice(1).forEach((step, i) => expect(step.at).toBeGreaterThan(steps[i].at))
  })

  it('says nothing about clouds in the shade', async () => {
    const forecasts = new Map([['2026-12-26', hours('2026-12-26', () => 50)]])
    const { steps } = await widgetSteps(POINT, courtyard, clock('2026-12-26', 3), 1, TZ, forecasts)
    expect(steps.every(({ note }) => note === undefined)).toBe(true)
  })
})

describe('widgetPlan', () => {
  const place = (name: string) => ({ favourite: { name, seat: POINT }, buildings: [] })

  it('keeps the first places only', async () => {
    const plan = await widgetPlan(['a', 'b', 'c', 'd', 'e', 'f'].map(place), clock('2026-12-26', 12), 1, TZ)
    expect(plan!.places.map(({ name }) => name)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(plan!.places).toHaveLength(WIDGET_PLACES)
  })

  it('stops when cancelled', async () => {
    expect(await widgetPlan([place('a')], clock('2026-12-26', 12), 1, TZ, () => true)).toBeNull()
  })
})
