import { useEffect, useRef, useState } from 'react'
import type { Favourite } from '../lib/favourites'
import { buildingsAround } from '../lib/nearbyBuildings'
import { fetchForecast } from '../lib/openMeteo'
import { SAVED_FORECAST_DAYS } from '../lib/savedPlaces'
import type { Building } from '../lib/shadow'
import { hasWidget, saveWidgetPlan } from '../lib/sunWidget'
import { addDays, todayInTz } from '../lib/time'
import { withinLimit } from '../lib/wait'
import { widgetPlan, WIDGET_PLACES, type Forecasts } from '../lib/widgetPlan'

/** Work the days out again when the app comes back after this long. */
const REPLAN_MS = 60 * 60_000
/** On opening, what is on screen loads first. */
const HEAD_START_MS = 4000

/**
 * Today and tomorrow only: the widget may show a forecast long after it was
 * made, and one for later days would be a guess by then.
 */
const CLOUD_DAYS = [0, 1]

async function forecastsFor([lon, lat]: Favourite['seat'], today: string): Promise<Forecasts> {
  const days = await Promise.all(
    CLOUD_DAYS.map(async (day) => {
      const date = addDays(today, day)
      const forecast = await withinLimit(fetchForecast(lat, lon, date)).catch(() => null)
      return forecast && ([date, forecast.hours] as const)
    }),
  )
  return new Map(days.filter((day) => day !== null))
}

async function plan(favourites: Favourite[], isCancelled: () => boolean) {
  const places: { favourite: Favourite; buildings: Building[]; forecasts: Forecasts }[] = []
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const today = todayInTz(timeZone)
  for (const favourite of favourites.slice(0, WIDGET_PLACES)) {
    const [lon, lat] = favourite.point
    try {
      const [buildings, forecasts] = await Promise.all([
        withinLimit(buildingsAround(lat, lon)),
        forecastsFor(favourite.seat, today),
      ])
      places.push({ favourite, buildings, forecasts })
    } catch (error) {
      // Without its buildings a place would look sunny all day, so it is left out.
      console.error('[widget]', error)
    }
    if (isCancelled()) return null
  }
  // Better the days worked out earlier than an empty widget.
  if (places.length === 0 && favourites.length > 0) throw new Error('No map for any saved place')
  return widgetPlan(places, new Date(), SAVED_FORECAST_DAYS, timeZone, isCancelled)
}

/** Keeps the coming week of the saved places ready for the home-screen widget. */
export function useSunWidget(favourites: Favourite[], online: boolean) {
  const [round, setRound] = useState(0)
  const plannedAt = useRef(0)

  useEffect(() => {
    if (!hasWidget()) return
    let cancelled = false
    const work = async () => {
      const next = await plan(favourites, () => cancelled)
      if (!next || cancelled) return
      await saveWidgetPlan(next)
      plannedAt.current = Date.now()
    }
    const timer = setTimeout(
      () => void work().catch((error: unknown) => console.error('[widget]', error)),
      Math.max(0, HEAD_START_MS - performance.now()),
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [favourites, online, round])

  useEffect(() => {
    const onChange = () => {
      if (!document.hidden && Date.now() - plannedAt.current > REPLAN_MS) setRound((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
}
