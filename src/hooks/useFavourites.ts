import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  addFavourite,
  isFavourite,
  moveFavourite,
  readFavourites,
  toggleFavourite,
  writeFavourites,
  type Favourite,
  type KeepState,
} from '../lib/favourites'
import type { Position } from 'geojson'
import { createKeeper, readKeptAreas, writeKeptAreas } from '../lib/keptAreas'
import { storeKey } from '../lib/offlineArea'
import type { NearbyPlace, PlaceAnswer } from '../lib/places'
import {
  forgetPlaceOffline,
  mapFilesFor,
  SAVED_FORECAST_DAYS,
  savePlaceOffline,
  type SavedPlace,
} from '../lib/savedPlaces'
import { addDays, todayInTz } from '../lib/time'
import { useOnline } from './useOnline'
import { useStoredBoolean } from './useStoredBoolean'

// One for the whole app, outside React: only one sync may run at a time, and it
// goes on when the screen that started it is gone.
const keeper = createKeeper({
  save: async (area, onFiles, onProgress) => {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const today = todayInTz(timezone)
    const dates = Array.from({ length: SAVED_FORECAST_DAYS }, (_, day) => addDays(today, day))
    onFiles((await mapFilesFor(area.lat, area.lon)).map(storeKey))
    return savePlaceOffline({ ...area, timezone }, dates, onProgress)
  },
  forget: forgetPlaceOffline,
  read: readKeptAreas,
  write: writeKeptAreas,
})

const STORE_ERROR = 'This device would not store your saved places. They will be gone when you close Sunspot.'

/** The user's saved places, and the files around them for use without internet. Use it once, near the top. */
export function useFavourites(plannerAreas: SavedPlace[]): {
  favourites: Favourite[]
  toggle: (found: Pick<PlaceAnswer, 'place' | 'point'>) => void
  add: (found: Pick<PlaceAnswer, 'place' | 'point'>) => void
  /** Returns the place as it is after the move. */
  move: (moved: Favourite, chosen: Position, seat: Position) => Favourite
  isSaved: (place: NearbyPlace) => boolean
  offline: boolean
  setOffline: (on: boolean) => void
  keep: KeepState
  storeError: string | null
  /** The areas kept here; count them as remaining when removing a planner area. */
  keptAreas: SavedPlace[]
} {
  const [favourites, setFavourites] = useState(readFavourites)
  const [storeError, setStoreError] = useState<string | null>(null)
  const [offline, setOffline] = useStoredBoolean('sunspot:keep-offline', true)
  const online = useOnline()
  const keep = useSyncExternalStore(keeper.subscribe, keeper.state)
  const keptAreas = useSyncExternalStore(keeper.subscribe, keeper.kept)

  // The list as of the last toggle, which may not be on screen yet.
  const latest = useRef(favourites)
  const change = useCallback((next: Favourite[]) => {
    latest.current = next
    setFavourites(next)
    setStoreError(writeFavourites(next) ? null : STORE_ERROR)
  }, [])
  const toggle = useCallback(
    (found: Pick<PlaceAnswer, 'place' | 'point'>) => change(toggleFavourite(latest.current, found)),
    [change],
  )
  const add = useCallback(
    (found: Pick<PlaceAnswer, 'place' | 'point'>) => change(addFavourite(latest.current, found)),
    [change],
  )
  const move = useCallback(
    (moved: Favourite, chosen: Position, seat: Position) => {
      const index = latest.current.indexOf(moved)
      change(moveFavourite(latest.current, moved, chosen, seat))
      return latest.current[index] ?? moved
    },
    [change],
  )
  const isSaved = useCallback((place: NearbyPlace) => isFavourite(favourites, place), [favourites])

  // Before the effect below, so no file is removed without knowing the planner's areas.
  useLayoutEffect(() => keeper.setPlannerAreas(plannerAreas), [plannerAreas])
  // Also runs when the app opens and when the connection returns, which is when a failure is tried again.
  useEffect(() => keeper.want({ favourites, offline, online }), [favourites, offline, online])

  return { favourites, toggle, add, move, isSaved, offline, setOffline, keep, storeError, keptAreas }
}
