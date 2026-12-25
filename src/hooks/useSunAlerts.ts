import { useCallback, useEffect, useRef, useState } from 'react'
import type { Favourite } from '../lib/favourites'
import { buildingsAround } from '../lib/nearbyBuildings'
import { askToAlert, canAlert, mayAlert, setAlerts } from '../lib/notifications'
import { fetchForecast } from '../lib/openMeteo'
import { SAVED_FORECAST_DAYS } from '../lib/savedPlaces'
import type { Building } from '../lib/shadow'
import { alertDays, DEFAULT_ALERT_MIN, isSureOf, longestSun, sunAlert, type SunAlert } from '../lib/sunAlerts'
import { breathe, withinLimit } from '../lib/wait'
import { useStoredBoolean, useStoredNumber } from './useStoredBoolean'

/** Plan again when the app comes back after this long: the days and the forecast have moved on. */
const REPLAN_MS = 60 * 60_000
/** On opening, what is on screen loads first. */
const HEAD_START_MS = 4000

export type AlertState =
  /** On the website, where alerts do not exist. */
  | { status: 'unavailable' }
  | { status: 'off' }
  /** Android does not let the app show alerts. */
  | { status: 'blocked' }
  | { status: 'planning' }
  /** `next` is null when no saved place gets sun in the coming days. */
  | { status: 'ready'; next: SunAlert | null }
  | { status: 'error' }

async function planAlerts(favourites: Favourite[], alertMin: number, isCancelled: () => boolean): Promise<SunAlert[]> {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const now = new Date()
  const places: { favourite: Favourite; buildings: Building[] }[] = []
  for (const favourite of favourites) {
    const [lon, lat] = favourite.point
    try {
      places.push({ favourite, buildings: await withinLimit(buildingsAround(lat, lon)) })
    } catch (error) {
      // Without its buildings a place would look sunny all day, so it is left out.
      console.error('[alerts]', error)
    }
    if (isCancelled()) return []
  }
  if (places.length === 0 && favourites.length > 0) throw new Error('No map for any saved place')

  const alerts: SunAlert[] = []
  for (const day of alertDays(now, alertMin, SAVED_FORECAST_DAYS, timeZone)) {
    const forecasts = await Promise.all(
      places.map(({ favourite: { point } }) => withinLimit(fetchForecast(point[1], point[0], day.date)).catch(() => null)),
    )
    const windows = []
    for (const [i, { favourite, buildings }] of places.entries()) {
      await breathe()
      if (isCancelled()) return []
      windows.push({ favourite, window: longestSun(favourite.seat, buildings, day, forecasts[i], timeZone) })
    }
    const alert = sunAlert(day, windows, isSureOf(day.date, now, forecasts, timeZone))
    if (alert) alerts.push(alert)
  }
  return alerts
}

/** The daily alert about the saved places: keeps the coming week of alerts waiting on the phone. */
export function useSunAlerts(favourites: Favourite[], online: boolean) {
  const [on, setOn] = useStoredBoolean('sunspot:sun-alert', false)
  const [time, setTime] = useStoredNumber('sunspot:sun-alert-time', DEFAULT_ALERT_MIN)
  const [state, setState] = useState<AlertState>(() =>
    !canAlert() ? { status: 'unavailable' } : { status: on ? 'planning' : 'off' },
  )
  const [round, setRound] = useState(0)
  const plannedAt = useRef(0)

  useEffect(() => {
    if (!canAlert()) return
    if (!on) {
      // Here and not in `turn`, so a plan under way is cancelled first.
      setAlerts([]).catch((error: unknown) => console.error('[alerts]', error))
      return
    }
    let cancelled = false
    const isCancelled = () => cancelled
    const work = async () => {
      if (!(await mayAlert())) {
        if (!cancelled) setState({ status: 'blocked' })
        return
      }
      const alerts = await planAlerts(favourites, time, isCancelled)
      if (cancelled) return
      await setAlerts(alerts)
      plannedAt.current = Date.now()
      if (!cancelled) setState({ status: 'ready', next: alerts[0] ?? null })
    }
    const timer = setTimeout(
      () => {
        work().catch((error: unknown) => {
          // The alerts planned earlier keep waiting on the phone.
          console.error('[alerts]', error)
          if (!cancelled) setState({ status: 'error' })
        })
      },
      Math.max(0, HEAD_START_MS - performance.now()),
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [on, time, favourites, online, round])

  useEffect(() => {
    // Also picks up a permission changed in Android's settings.
    const onChange = () => {
      if (!document.hidden && Date.now() - plannedAt.current > REPLAN_MS) setRound((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])

  const turn = useCallback(
    async (next: boolean) => {
      try {
        if (!next) {
          setOn(false)
          setState({ status: 'off' })
        } else if (await askToAlert()) {
          setState({ status: 'planning' })
          setOn(true)
          // It may have been on already, but blocked in Android's settings.
          setRound((n) => n + 1)
        } else {
          setState({ status: 'blocked' })
        }
      } catch (error) {
        console.error('[alerts]', error)
        setState({ status: 'error' })
      }
    },
    [setOn],
  )

  const changeTime = useCallback(
    (minutes: number) => {
      setState({ status: 'planning' })
      setTime(minutes)
    },
    [setTime],
  )

  return { state, on: on && state.status !== 'blocked', turn, time, setTime: changeTime }
}

export type SunAlerts = ReturnType<typeof useSunAlerts>
