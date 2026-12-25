import { useEffect, useRef, useState } from 'react'
import type { Favourite } from '../lib/favourites'
import { buildingsAround } from '../lib/nearbyBuildings'
import { SAVED_FORECAST_DAYS } from '../lib/savedPlaces'
import type { Building } from '../lib/shadow'
import { hasWidget, saveWidgetPlan } from '../lib/sunWidget'
import { withinLimit } from '../lib/wait'
import { widgetPlan, WIDGET_PLACES } from '../lib/widgetPlan'

/** Work the days out again when the app comes back after this long. */
const REPLAN_MS = 60 * 60_000
/** On opening, what is on screen loads first. */
const HEAD_START_MS = 4000

async function plan(favourites: Favourite[], isCancelled: () => boolean) {
  const places: { favourite: Favourite; buildings: Building[] }[] = []
  for (const favourite of favourites.slice(0, WIDGET_PLACES)) {
    const [lon, lat] = favourite.point
    try {
      places.push({ favourite, buildings: await withinLimit(buildingsAround(lat, lon)) })
    } catch (error) {
      // Without its buildings a place would look sunny all day, so it is left out.
      console.error('[widget]', error)
    }
    if (isCancelled()) return null
  }
  // Better the days worked out earlier than an empty widget.
  if (places.length === 0 && favourites.length > 0) throw new Error('No map for any saved place')
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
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
