import type { Position } from 'geojson'
import { sunShare } from '../lib/daySun'
import type { HereAnswer } from '../lib/here'
import { todayInTz } from '../lib/time'
import { useForecast } from './useForecast'

/**
 * How much of the sun at a spot the clouds let through, from `at` until it
 * ends there, 0 to 1. Null in the shade, at night and without a forecast.
 */
export function useSunShare(point: Position, answer: HereAnswer | null, at: Date, timeZone: string): number | null {
  const forecast = useForecast(point[1], point[0], todayInTz(timeZone, at), answer?.state === 'sun')
  if (!answer || forecast.status !== 'ready') return null
  return sunShare(answer, at, forecast.forecast.hours, point, timeZone)
}
