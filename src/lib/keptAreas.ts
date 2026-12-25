// The map files kept around the user's favourites, for use without internet.
// This decides which areas to fetch and which to drop, and does it one step at
// a time. The areas the user saved in the planner are a separate list that is
// never changed here; it only counts when deciding which files are still needed.

import type { Favourite, KeepState } from './favourites'
import type { Place } from './geocode'
import { parseSavedPlaces, savedPlaceId, unsharedKeys, type SavedPlace } from './savedPlaces'

export const KEPT_AREAS_KEY = 'sunspot:kept-areas'

export function readKeptAreas(): SavedPlace[] {
  try {
    return parseSavedPlaces(window.localStorage.getItem(KEPT_AREAS_KEY))
  } catch {
    return []
  }
}

/** False when the device would not store the list. */
export function writeKeptAreas(areas: SavedPlace[]): boolean {
  try {
    window.localStorage.setItem(KEPT_AREAS_KEY, JSON.stringify(areas))
    return true
  } catch {
    return false
  }
}

const idOf = ({ lat, lon }: Place) => savedPlaceId(lat, lon)

/** The areas the favourites need. Favourites close together share one. */
export function wantedAreas(favourites: Favourite[]): Place[] {
  const areas = new Map<string, Place>()
  for (const { name, point } of favourites) {
    const area = { lat: point[1], lon: point[0], label: name }
    if (!areas.has(idOf(area))) areas.set(idOf(area), area)
  }
  return [...areas.values()]
}

/**
 * An area is listed before its files are fetched, so that they can be found and
 * removed even when the app is closed halfway. Until all are there it has no date.
 */
const NOT_YET = ''
export const isComplete = (area: SavedPlace) => area.savedAt !== NOT_YET

/** The forecast kept with an area starts on the day it was saved, so it is renewed daily. */
const isFromToday = (area: SavedPlace, now: Date) => new Date(area.savedAt).toDateString() === now.toDateString()

export interface Wanted {
  favourites: Favourite[]
  /** The setting "Work without internet". */
  offline: boolean
}

/** Which areas to fetch, missing ones before those that only need renewing, and which to drop. */
export function planAreas(
  { favourites, offline }: Wanted,
  kept: SavedPlace[],
  now: Date,
): { fetch: Place[]; drop: SavedPlace[] } {
  const wanted = offline ? wantedAreas(favourites) : []
  const wantedIds = new Set(wanted.map(idOf))
  const keptById = new Map(kept.map((area) => [area.id, area]))
  const isReady = (area: Place) => {
    const known = keptById.get(idOf(area))
    return known !== undefined && isComplete(known)
  }
  return {
    fetch: [
      ...wanted.filter((area) => !isReady(area)),
      ...wanted.filter((area) => isReady(area) && !isFromToday(keptById.get(idOf(area))!, now)),
    ],
    drop: kept.filter(({ id }) => !wantedIds.has(id)),
  }
}

export interface KeeperTools {
  /** Fetches an area. Calls `onFiles` with the store names of its files before fetching any. */
  save: (
    area: Place,
    onFiles: (keys: string[]) => void,
    onProgress: (done: number, total: number) => void,
  ) => Promise<SavedPlace>
  /** Removes the files of `removed` that none of `remaining` uses. */
  forget: (removed: SavedPlace, remaining: SavedPlace[]) => Promise<void>
  read: () => SavedPlace[]
  write: (areas: SavedPlace[]) => unknown
  now?: () => Date
}

export interface Keeper {
  /** Says what is wanted from here on, and starts the work unless it is already going. */
  want: (wanted: Wanted & { online: boolean }) => void
  /** The areas saved in the planner, whose files must stay. */
  setPlannerAreas: (areas: SavedPlace[]) => void
  kept: () => SavedPlace[]
  state: () => KeepState
  subscribe: (onChange: () => void) => () => void
}

/** Progress is told in this many steps, not per file: each one redraws the screen. */
const PROGRESS_STEPS = 20

const andOthers = (names: string[]) =>
  names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} more ${names.length === 2 ? 'place' : 'places'}`

/** Keeps the files on the device in step with the favourites, one area at a time. */
export function createKeeper({ save, forget, read, write, now = () => new Date() }: KeeperTools): Keeper {
  let wanted: Wanted & { online: boolean } = { favourites: [], offline: false, online: false }
  let planner: SavedPlace[] = []
  let kept = read()
  let state: KeepState = { status: 'idle' }
  let asked = false
  let running = false
  const listeners = new Set<() => void>()

  const tell = () => listeners.forEach((listener) => listener())
  const setState = (next: KeepState) => {
    if (next.status === 'idle' && state.status === 'idle') return
    state = next
    tell()
  }
  const setKept = (next: SavedPlace[]) => {
    kept = next
    // When the device will not store the list it still holds for this visit.
    write(next)
    tell()
  }
  /** Replaces an area in place, or adds it. */
  const put = (area: SavedPlace) =>
    setKept(kept.some(({ id }) => id === area.id) ? kept.map((old) => (old.id === area.id ? area : old)) : [...kept, area])

  const fetchArea = async (area: Place, onProgress: (done: number, total: number) => void) => {
    const id = idOf(area)
    const before = kept.find((other) => other.id === id)
    const record = await save(
      area,
      (keys) =>
        put({
          ...(before ?? { ...area, id, savedAt: NOT_YET, bytes: 0 }),
          keys: [...new Set([...(before?.keys ?? []), ...keys])],
        }),
      onProgress,
    )
    // Files listed earlier that this area no longer needs.
    const listed = kept.find((other) => other.id === id)
    const remaining = [record, ...kept.filter((other) => other.id !== id), ...planner]
    if (listed && unsharedKeys(listed, remaining).length > 0) {
      try {
        await forget(listed, remaining)
      } catch {
        // Keep them listed, to go when the area goes.
        put({ ...record, keys: [...new Set([...record.keys, ...listed.keys])] })
        return
      }
    }
    put(record)
  }

  const dropArea = async (area: SavedPlace) => {
    // Files first: if the app is closed in between, the area is still listed and goes next time.
    await forget(area, [...kept.filter(({ id }) => id !== area.id), ...planner])
    setKept(kept.filter(({ id }) => id !== area.id))
  }

  /** Works until nothing is left to do. Every step looks again at what is wanted by then. */
  const pass = async () => {
    // Each area gets one try, so a failure cannot go round in circles.
    const fetched = new Set<string>()
    const dropped = new Set<string>()
    let failed = false
    for (;;) {
      const plan = planAreas(wanted, kept, now())
      const drop = plan.drop.find(({ id }) => !dropped.has(id))
      if (drop) {
        dropped.add(drop.id)
        try {
          await dropArea(drop)
        } catch (error) {
          console.warn('[kept areas] files not removed yet:', error)
        }
        continue
      }
      const queue = wanted.online ? plan.fetch.filter((area) => !fetched.has(idOf(area))) : []
      if (queue.length === 0) break
      const [area] = queue
      const before = fetched.size
      fetched.add(idOf(area))
      let step = -1
      const progress = (done: number, total: number) => {
        const next = Math.floor((done / Math.max(1, total)) * PROGRESS_STEPS)
        if (next === step) return
        step = next
        // The areas are all the same size on the ground, so the others count as large as this one.
        setState({ status: 'saving', done: before * total + done, total: (before + queue.length) * total })
      }
      progress(0, 1)
      try {
        await fetchArea(area, progress)
      } catch (error) {
        failed = true
        console.warn('[kept areas] area not saved:', error)
      }
    }
    // An area that is there but could not be renewed still works, so only missing ones are a problem.
    const missing = planAreas(wanted, kept, now()).fetch.filter(
      (area) => !kept.some((other) => other.id === idOf(area) && isComplete(other)),
    )
    if (missing.length === 0) return setState({ status: 'idle' })
    const names = andOthers(missing.map(({ label }) => label))
    setState({
      status: 'error',
      message: failed
        ? `The files for ${names} could not be saved. Sunspot tries again when there is a connection.`
        : `The files for ${names} are not saved yet. Sunspot saves them when there is a connection.`,
    })
  }

  const run = async () => {
    if (running) return
    running = true
    // Requests made in one go, such as React's double effects in development, become one.
    await Promise.resolve()
    try {
      while (asked) {
        asked = false
        await pass()
      }
    } finally {
      running = false
    }
  }

  return {
    want: (next) => {
      wanted = next
      asked = true
      void run()
    },
    setPlannerAreas: (areas) => {
      planner = areas
    },
    kept: () => kept,
    state: () => state,
    subscribe: (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
  }
}
