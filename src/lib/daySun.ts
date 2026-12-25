// One day of sun at one spot, for the arc on the Here screen.

import type { Position } from 'geojson'
import { analyzePoint, type SampleState } from './analysis'
import { STEP_MINUTES } from './constants'
import { minutesInTz } from './here'
import type { Building } from './shadow'
import { getSunTimes } from './sun'

/** Minutes after midnight. */
export interface SunStretch {
  from: number
  until: number
  state: 'sun' | 'shade'
}

export interface DaySun {
  /** The sun comes over the horizon, and goes under it. */
  rise: number
  set: number
  /** Without gaps from `rise` to `set`. */
  stretches: SunStretch[]
  sunMinutes: number
}

/** Null when the sun does not rise that day. */
export function daySun(point: Position, buildings: Building[], date: string, timeZone: string): DaySun | null {
  const { samples } = analyzePoint(point, buildings, date, 0, 1440, timeZone)
  const states = samples.map(({ state }) => state)
  // A shadow or gap that is gone by the next step does not count, as in answerHere.
  const steady = states.map((state, i): SampleState => {
    const before = states[i - 1]
    return state !== 'night' && before !== 'night' && before === states[i + 1] ? before : state
  })
  /** The minute the state turns, between the step before `index` and `index`. */
  const turn = (index: number) => {
    const end = index * STEP_MINUTES
    const minutes = analyzePoint(point, buildings, date, end - STEP_MINUTES, end, timeZone, 1).samples
    return minutes.find(({ state }) => state === states[index])?.minutes ?? end
  }

  const stretches: SunStretch[] = []
  steady.forEach((state, i) => {
    const changed = i > 0 && state !== steady[i - 1]
    if (i > 0 && !changed) return
    const at = changed ? turn(i) : 0
    const last = stretches.at(-1)
    if (last && last.until === 1440) last.until = at
    if (state !== 'night') stretches.push({ from: at, until: 1440, state })
  })
  if (stretches.length === 0) return null
  // The edge of the sun shows a few minutes before its middle is up, which is what
  // "sunrise" means everywhere else in the app.
  const { sunrise, sunset } = getSunTimes(date, timeZone, point[1], point[0])
  const [first, last] = [stretches[0], stretches.at(-1)!]
  if (sunrise && first.from > 0) first.from = Math.min(first.from, minutesInTz(sunrise, timeZone))
  if (sunset && last.until < 1440) last.until = Math.max(last.until, minutesInTz(sunset, timeZone))
  return {
    rise: stretches[0].from,
    set: stretches.at(-1)!.until,
    stretches,
    sunMinutes: stretches.reduce((sum, { from, until, state }) => sum + (state === 'sun' ? until - from : 0), 0),
  }
}

export const stretchAt = ({ stretches }: DaySun, minutes: number): SunStretch =>
  stretches.find(({ until }) => minutes < until) ?? stretches.at(-1)!

/** "3 h 20 min", "45 min" or "2 h". */
export function hoursWords(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return [hours > 0 && `${hours} h`, (rest > 0 || hours === 0) && `${rest} min`].filter(Boolean).join(' ')
}
