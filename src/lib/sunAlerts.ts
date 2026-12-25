// The daily alert about the saved places: when each is in the sun, in words.
// Showing alerts on the phone is in notifications.ts, timing in useSunAlerts.ts.

import type { Position } from 'geojson'
import { analyzePoint, type SampleState } from './analysis'
import { STEP_MINUTES } from './constants'
import type { Favourite } from './favourites'
import { hourAt, type Forecast } from './openMeteo'
import type { Building } from './shadow'
import { hourSunFactor } from './sunFactor'
import { addDays, diffDays, formatMinutes, todayInTz, zonedToUtc } from './time'
import { weatherLabel } from './weatherLabel'

export const DEFAULT_ALERT_MIN = 9 * 60
/** From this time of day an alert is about the next day: the sun of today is over, or nearly. */
export const EVENING_MIN = 18 * 60
/** Where the day starts in an alert sent the evening before. */
const MORNING_MIN = 8 * 60
/** Less sun than this in one go is not worth an alert. */
const WORTH_MIN = 30
/** Names in one alert; more would not fit on a phone. */
const NAMES = 3

/** One stretch of sun, in minutes after midnight. */
export interface SunWindow {
  from: number
  until: number
  /** It ends because the sun goes down. */
  toSunset: boolean
}

export interface SunAlert {
  /** The same day always has the same number, so an alert replaces its older version. */
  id: number
  at: Date
  title: string
  /** One line per place. */
  lines: string[]
}

/** When an alert goes off, and which day it is about. */
export interface AlertDay {
  at: Date
  date: string
  /** The sun counts from this minute of `date`. */
  from: number
}

/** The coming alerts whose day lies within the `days` the forecast covers, today included. */
export function alertDays(now: Date, alertMin: number, days: number, timeZone: string): AlertDay[] {
  const today = todayInTz(timeZone, now)
  const isEvening = alertMin >= EVENING_MIN
  return Array.from({ length: isEvening ? days - 1 : days }, (_, day) => {
    const sent = addDays(today, day)
    return {
      at: zonedToUtc(sent, alertMin, timeZone),
      date: isEvening ? addDays(sent, 1) : sent,
      from: isEvening ? MORNING_MIN : alertMin,
    }
  }).filter(({ at }) => at > now)
}

/**
 * The longest stretch of sun at a point after minute `from`: no building in the
 * way and, with a forecast, no overcast or rainy hour. Null when it is too
 * short to go out for.
 */
export function longestSun(
  point: Position,
  buildings: Building[],
  { date, from }: Pick<AlertDay, 'date' | 'from'>,
  forecast: Forecast | null,
  timeZone: string,
): SunWindow | null {
  const [lon, lat] = point
  const { samples } = analyzePoint(point, buildings, date, from, 1440, timeZone)
  const cloudy = new Map<number, boolean>()
  const isCloudy = (minutes: number) => {
    const hour = forecast && hourAt(forecast, minutes)
    if (!hour) return false
    const index = Math.floor(minutes / 60)
    if (!cloudy.has(index)) {
      const label = weatherLabel(hourSunFactor(hour, lat, lon, timeZone), hour.precipitationProbability)
      cloudy.set(index, label === 'Overcast' || label === 'Rainy')
    }
    return cloudy.get(index)!
  }
  const states: SampleState[] = samples.map(({ minutes, state }) =>
    state === 'sun' && isCloudy(minutes) ? 'shade' : state,
  )

  let best: { first: number; end: number } | null = null
  for (let i = 0; i < states.length; i++) {
    if (states[i] !== 'sun') continue
    const first = i
    // A shadow that is gone by the next step, such as a chimney's, does not end it.
    while (states[i] === 'sun' || (states[i] === 'shade' && states[i + 1] === 'sun')) i++
    if (!best || i - first > best.end - best.first) best = { first, end: i }
  }
  if (!best) return null

  // The steps are coarse: find the minute a shadow moves on or off. Clouds change on the hour.
  const minuteBefore = (index: number, isIt: (state: SampleState) => boolean, isShadow: boolean) => {
    const minutes = samples[index]?.minutes ?? 1440
    if (!isShadow) return minutes
    const between = analyzePoint(point, buildings, date, minutes - STEP_MINUTES, minutes, timeZone, 1).samples
    return between.find(({ state }) => isIt(state))?.minutes ?? minutes
  }
  const window = {
    from: minuteBefore(best.first, (state) => state === 'sun', best.first > 0 && samples[best.first - 1].state !== 'sun'),
    until: minuteBefore(best.end, (state) => state !== 'sun', samples[best.end]?.state !== 'sun'),
    toSunset: states[best.end] === 'night',
  }
  return window.until - window.from >= WORTH_MIN ? window : null
}

/** "12:10 to 15:18", or "until 15:18" when the sun is there from the start. */
export function windowWords({ from, until, toSunset }: SunWindow, dayStart: number): string {
  const end = toSunset ? 'sunset' : formatMinutes(until)
  return from === dayStart ? `until ${end}` : `${formatMinutes(from)} to ${end}`
}

export const weekday = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))

/** The alert for one day, or null when no saved place gets sun worth going out for. */
export function sunAlert(
  day: AlertDay,
  places: { favourite: Pick<Favourite, 'name'>; window: SunWindow | null }[],
  isSure: boolean,
): SunAlert | null {
  const sunny = places
    .flatMap(({ favourite, window }) => (window ? [{ name: favourite.name, window }] : []))
    .sort((a, b) => b.window.until - b.window.from - (a.window.until - a.window.from))
  if (sunny.length === 0) return null
  const lines = sunny.slice(0, NAMES).map(({ name, window }) => `${name}: ${windowWords(window, day.from)}`)
  if (sunny.length > NAMES) lines.push(`And ${sunny.length - NAMES} more`)
  if (!isSure) lines.push('If the sky is clear.')
  // The weekday, not "today": a phone that was off shows the alert later.
  return { id: Number(day.date.replaceAll('-', '')), at: day.at, title: `Sun on ${weekday(day.date)}`, lines }
}

/** A forecast is trusted without a reminder for today and tomorrow only, and when it is fresh. */
export const isSureOf = (date: string, now: Date, forecasts: (Forecast | null)[], timeZone: string) =>
  diffDays(todayInTz(timeZone, now), date) <= 1 && forecasts.every((forecast) => forecast !== null && !forecast.savedAt)
