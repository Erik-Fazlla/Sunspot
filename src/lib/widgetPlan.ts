// What the home-screen widget says about the saved places in the coming days.
// The widget cannot work out shadows itself, so it gets every line of text
// ahead of time, each with the moment it starts to hold.

import type { Favourite } from './favourites'
import { answerHere, minutesInTz } from './here'
import type { Building } from './shadow'
import type { SampleState } from './analysis'
import { getSunTimes } from './sun'
import { addDays, formatMinutes, todayInTz, zonedToUtc } from './time'
import { pacer } from './wait'

/** More would not fit on a home screen. */
export const WIDGET_PLACES = 5

/** From `at` (milliseconds) until the next step, the widget shows this text. */
export interface WidgetStep {
  at: number
  state: SampleState
  text: string
}

export interface WidgetPlan {
  places: { name: string; steps: WidgetStep[] }[]
  /** After this moment nothing is known. */
  end: number
}

const MINUTE_MS = 60_000

/** One stretch of sun, shade or night; `toSunset` when only the sunset ends it. */
interface Stretch {
  at: number
  state: SampleState
  toSunset: boolean
}

async function stretches(
  seat: Favourite['seat'],
  buildings: Building[],
  from: number,
  end: number,
  timeZone: string,
  pause: () => Promise<void>,
): Promise<Stretch[]> {
  const [lon, lat] = seat
  const found: Stretch[] = []
  for (let at = from; at < end; ) {
    await pause()
    const date = todayInTz(timeZone, new Date(at))
    const { state, until } = answerHere(seat, buildings, new Date(at), timeZone)
    if (found.at(-1)?.state !== state) found.push({ at, state, toSunset: until === null })
    const midnight = zonedToUtc(addDays(date, 1), 0, timeZone).getTime()
    const { sunrise, sunset } = getSunTimes(date, timeZone, lat, lon)
    const change =
      until !== null
        ? zonedToUtc(date, until, timeZone).getTime()
        : ((state === 'night' ? sunrise : sunset)?.getTime() ?? midnight)
    // Around sunrise and sunset the state turns a few minutes off the official time.
    const isOver = change <= at
    const next = !isOver ? change : state === 'night' && sunset && at > sunset.getTime() ? midnight : at + MINUTE_MS
    at = Math.ceil(Math.min(next, midnight) / MINUTE_MS) * MINUTE_MS
  }
  return found
}

/** The lines for one place from `now` on, for `days` days, today included. */
export async function widgetSteps(
  seat: Favourite['seat'],
  buildings: Building[],
  now: Date,
  days: number,
  timeZone: string,
  pause = pacer(),
): Promise<{ steps: WidgetStep[]; end: number }> {
  const from = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS
  const today = todayInTz(timeZone, now)
  const end = zonedToUtc(addDays(today, days), 0, timeZone).getTime()
  // One day further, so the last night knows what comes after it.
  const last = zonedToUtc(addDays(today, days + 1), 0, timeZone).getTime()
  const all = await stretches(seat, buildings, from, last, timeZone, pause)
  const clock = (at: number) => formatMinutes(minutesInTz(new Date(at), timeZone))

  /** At night: when the sun is back, as seen from `at`. */
  const nightText = (at: number) => {
    const day = todayInTz(timeZone, new Date(at))
    const sunnyOn = (date: string) =>
      all.find((stretch) => stretch.at > at && stretch.state === 'sun' && todayInTz(timeZone, new Date(stretch.at)) === date)
    const isEvening = !all.some(
      (stretch) => stretch.at > at && stretch.state !== 'night' && todayInTz(timeZone, new Date(stretch.at)) === day,
    )
    const sun = sunnyOn(isEvening ? addDays(day, 1) : day)
    if (!sun) return isEvening ? 'No sun tomorrow' : 'No sun today'
    return isEvening ? `Sun tomorrow from ${clock(sun.at)}` : `Sun today from ${clock(sun.at)}`
  }

  const steps: WidgetStep[] = []
  for (const [i, { at, state, toSunset }] of all.entries()) {
    if (at >= end) break
    if (state === 'night') {
      steps.push({ at, state, text: nightText(at) })
      // After midnight "tomorrow" is today.
      const midnight = zonedToUtc(addDays(todayInTz(timeZone, new Date(at)), 1), 0, timeZone).getTime()
      const next = all[i + 1]?.at ?? end
      if (midnight < next && midnight < end) steps.push({ at: midnight, state, text: nightText(midnight) })
    } else {
      const until = toSunset || !all[i + 1] ? 'sunset' : clock(all[i + 1].at)
      steps.push({ at, state, text: `${state === 'sun' ? 'Sun' : 'Shade'} until ${until}` })
    }
  }
  return { steps, end }
}

/** Resolves to null when `isCancelled` turns true. */
export async function widgetPlan(
  places: { favourite: Pick<Favourite, 'name' | 'seat'>; buildings: Building[] }[],
  now: Date,
  days: number,
  timeZone: string,
  isCancelled: () => boolean = () => false,
): Promise<WidgetPlan | null> {
  const plan: WidgetPlan = { places: [], end: zonedToUtc(addDays(todayInTz(timeZone, now), days), 0, timeZone).getTime() }
  for (const { favourite, buildings } of places.slice(0, WIDGET_PLACES)) {
    const { steps } = await widgetSteps(favourite.seat, buildings, now, days, timeZone)
    if (isCancelled()) return null
    plan.places.push({ name: favourite.name, steps })
  }
  return plan
}
