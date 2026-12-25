import { minutesInTz } from '../lib/here'
import { hourSunFactor } from '../lib/sunFactor'
import { todayInTz } from '../lib/time'
import { weatherLabel } from '../lib/weatherLabel'
import { useForecast } from './useForecast'

export type Cloud = 'some' | 'cloudy' | 'rain'

/** What the forecast puts between the sun and a spot at a moment; null for a clear sky or no forecast. */
export function useSky(lat: number, lon: number, at: Date, timeZone: string, enabled: boolean): Cloud | null {
  const forecast = useForecast(lat, lon, todayInTz(timeZone, at), enabled)
  if (!enabled || forecast.status !== 'ready') return null
  const hour = forecast.forecast.hours[Math.floor(minutesInTz(at, timeZone) / 60)]
  if (!hour) return null
  switch (weatherLabel(hourSunFactor(hour, lat, lon, timeZone), hour.precipitationProbability)) {
    case 'Partly sunny':
      return 'some'
    case 'Overcast':
      return 'cloudy'
    case 'Rainy':
      return 'rain'
    default:
      return null
  }
}
