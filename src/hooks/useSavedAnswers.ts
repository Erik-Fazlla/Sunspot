import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Favourite } from '../lib/favourites'
import { answerHere } from '../lib/here'
import { buildingsAround } from '../lib/nearbyBuildings'
import { mayStillShow, nowStep, placeKey, savedMoment, type SavedRow } from '../lib/savedAnswers'
import type { Building } from '../lib/shadow'
import { useNow } from './useNow'

/** A connection that hangs must not hold up the places after it. */
const LOAD_LIMIT_MS = 20_000

/** Let the screen draw and react between two places. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function withinLimit<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The map took too long')), LOAD_LIMIT_MS)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/**
 * What the sun does at every saved place, worked out one place at a time while
 * the screen is `active`. Earlier answers stay until the new ones are ready.
 */
export function useSavedAnswers(favourites: Favourite[], active: boolean, timeZone: string) {
  const step = nowStep(useNow())
  const first = favourites[0]?.point
  const moment = useMemo(
    () => (active && first ? savedMoment(new Date(step), first, timeZone) : null),
    [active, first, step, timeZone],
  )

  const [rows, setRows] = useState<ReadonlyMap<string, SavedRow>>(new Map())
  // Buildings do not change, so each place is read once; a read under way is shared.
  const known = useRef(new Map<string, Building[]>())
  const reading = useRef(new Map<string, Promise<Building[]>>())
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!moment) return
    let cancelled = false

    const read = (key: string, [lon, lat]: Favourite['point']) => {
      const under = reading.current.get(key)
      if (under) return under
      const work = withinLimit(buildingsAround(lat, lon))
      reading.current.set(key, work)
      work.then(
        (buildings) => {
          known.current.set(key, buildings)
          reading.current.delete(key)
        },
        // Not remembered: the connection may come back.
        () => reading.current.delete(key),
      )
      return work
    }

    const keys = new Set(favourites.map(placeKey))
    for (const key of known.current.keys()) if (!keys.has(key)) known.current.delete(key)
    const put = (key: string, row: SavedRow) =>
      setRows((rows) => new Map([...rows].filter(([other]) => keys.has(other))).set(key, row))

    const work = async () => {
      // Places already read come first: they need no connection and are quick.
      const isKnown = (favourite: Favourite) => known.current.has(placeKey(favourite))
      const inOrder = [...favourites.filter(isKnown), ...favourites.filter((favourite) => !isKnown(favourite))]
      for (const favourite of inOrder) {
        const key = placeKey(favourite)
        try {
          const buildings = known.current.get(key) ?? (await read(key, favourite.point))
          await breathe()
          if (cancelled) return
          const answer = answerHere(favourite.seat, buildings, moment.at, timeZone)
          put(key, { status: 'ready', answer, moment, buildings })
        } catch (error) {
          if (cancelled) return
          console.error('[saved]', error)
          put(key, { status: 'failed' })
        }
      }
    }
    void work()
    return () => {
      cancelled = true
    }
  }, [favourites, moment, timeZone, attempt])

  const rowFor = (favourite: Favourite): SavedRow | null => {
    const row = rows.get(placeKey(favourite))
    if (!row || !moment) return null
    return row.status === 'failed' || mayStillShow(row.moment, moment) ? row : null
  }

  const retry = useCallback((favourite: Favourite) => {
    // Back to "working", so the tap is seen to do something.
    setRows((rows) => new Map([...rows].filter(([key]) => key !== placeKey(favourite))))
    setAttempt((n) => n + 1)
  }, [])

  return { moment, rowFor, retry }
}
