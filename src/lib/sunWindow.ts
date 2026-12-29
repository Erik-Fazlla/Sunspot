// How much sun a spot gets between two times of a day: shade and clouds together.

import type { Position } from 'geojson'
import type { PointAnalysis } from './analysis'
import { hourSunFactor } from './sunFactor'
import type { HourWeather } from './weatherLabel'

export interface SunHour {
  /** 14 stands for 14:00 to 15:00, or the part of it inside the window. */
  hour: number
  /** 0 to 1; 1 is a clear sky with nothing in the way the whole time. */
  share: number
  /** The part out of the shade, 0 to 1; what `share` lacks of it is taken by clouds. */
  clear: number
}

export interface SunInWindow {
  minutes: number
  /** Minutes with nothing in the way of the sun. */
  clearMinutes: number
  /** What the clouds leave of those, in minutes of full sun. Null without a forecast. */
  fullMinutes: number | null
  /** Of the whole window, 0 to 1. Without a forecast it counts the shade only. */
  share: number
  hours: SunHour[]
}

export function sunInWindow(
  { samples }: Pick<PointAnalysis, 'samples'>,
  forecast: HourWeather[] | null,
  [lon, lat]: Position,
  timeZone: string,
): SunInWindow {
  const byHour = new Map<number, { minutes: number; clear: number }>()
  for (const { minutes, duration, state } of samples) {
    // A step can reach over the hour; each part counts for its own.
    for (let at = minutes; at < minutes + duration; ) {
      const hour = Math.floor(at / 60)
      const end = Math.min(minutes + duration, (hour + 1) * 60)
      const sum = byHour.get(hour) ?? { minutes: 0, clear: 0 }
      sum.minutes += end - at
      if (state === 'sun') sum.clear += end - at
      byHour.set(hour, sum)
      at = end
    }
  }
  const factorOf = (hour: number) => {
    const weather = forecast?.[hour]
    if (!weather || (weather.directRadiation === null && weather.cloudCover === null)) return null
    return hourSunFactor(weather, lat, lon, timeZone)
  }
  const all = [...byHour].map(([hour, sum]) => ({ hour, ...sum, factor: factorOf(hour) }))
  // One missing hour would make a sum of two different things.
  const isKnown = all.every(({ clear, factor }) => clear === 0 || factor !== null)
  const through = (clear: number, factor: number | null) => clear * (isKnown ? (factor ?? 0) : 1)
  const minutes = all.reduce((sum, hour) => sum + hour.minutes, 0)
  const full = all.reduce((sum, { clear, factor }) => sum + through(clear, factor), 0)
  return {
    minutes,
    clearMinutes: all.reduce((sum, { clear }) => sum + clear, 0),
    fullMinutes: isKnown ? full : null,
    share: minutes > 0 ? full / minutes : 0,
    hours: all.map(({ hour, minutes: length, clear, factor }) => ({
      hour,
      share: through(clear, factor) / length,
      clear: clear / length,
    })),
  }
}

const HALF_HOUR = 30

/** The times to choose from: every half hour strictly between two times, and the `extra` ones. In order, in minutes after midnight. */
export function timesBetween(after: number, before: number, extra: number[]): number[] {
  const times = [...extra]
  for (let at = (Math.floor(after / HALF_HOUR) + 1) * HALF_HOUR; at < before; at += HALF_HOUR) times.push(at)
  return [...new Set(times)].sort((a, b) => a - b)
}
