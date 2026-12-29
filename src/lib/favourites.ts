// Places the user keeps in the Saved tab. Only on this device.

import type { Position } from 'geojson'
import { isSamePlace, type NearbyPlace, type PlaceAnswer, type PlaceKind } from './places'

export interface Favourite {
  id: string
  name: string
  kind: PlaceKind
  /** Where the map has the place, [lon, lat]. */
  point: Position
  /** Where the answer is for: a café's street side, open ground in a park or square. */
  seat: Position
  /** The user moved the seat to the exact spot. */
  picked?: boolean
}

/** How far the files for use without internet are. */
export type KeepState =
  | { status: 'idle' }
  | { status: 'saving'; done: number; total: number }
  | { status: 'error'; message: string }

export const FAVOURITES_KEY = 'sunspot:favourites'

const KINDS: readonly unknown[] = ['cafe', 'park', 'square', 'own'] satisfies PlaceKind[]

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isWithin = (value: unknown, limit: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit
const isPosition = (value: unknown): value is Position =>
  Array.isArray(value) && isWithin(value[0], 180) && isWithin(value[1], 90)

/** Reads the stored list, dropping anything incomplete or not on the globe. */
export function parseFavourites(stored: string | null): Favourite[] {
  if (!stored) return []
  let data: unknown
  try {
    data = JSON.parse(stored)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  return (data as (Record<string, unknown> | null)[]).flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return []
    const { id, name, kind, point, seat, picked } = entry
    if (!isText(id) || !isText(name) || !KINDS.includes(kind) || !isPosition(point) || !isPosition(seat)) return []
    return [
      {
        id,
        name,
        kind: kind as PlaceKind,
        point: [point[0], point[1]],
        seat: [seat[0], seat[1]],
        ...(picked === true && { picked }),
      },
    ]
  })
}

export function readFavourites(): Favourite[] {
  try {
    return parseFavourites(window.localStorage.getItem(FAVOURITES_KEY))
  } catch {
    return []
  }
}

/** False when the device would not store the list. */
export function writeFavourites(list: Favourite[]): boolean {
  try {
    window.localStorage.setItem(FAVOURITES_KEY, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

export const isFavourite = (list: Favourite[], place: NearbyPlace): boolean =>
  list.some((favourite) => isSamePlace(favourite, place))

/** The list with the place at the top. Saving it again moves it there. */
export function addFavourite(list: Favourite[], { place, point }: Pick<PlaceAnswer, 'place' | 'point'>): Favourite[] {
  const { id, name, kind } = place
  const others = list.filter((favourite) => !isSamePlace(favourite, place))
  return [{ id, name, kind, point: place.point, seat: point }, ...others]
}

/** The list without the place when it is there, else with it added. Newest first. */
export function toggleFavourite(list: Favourite[], found: Pick<PlaceAnswer, 'place' | 'point'>): Favourite[] {
  if (isFavourite(list, found.place)) return list.filter((favourite) => !isSamePlace(favourite, found.place))
  return addFavourite(list, found)
}

/**
 * The list with one place moved to the exact spot the user showed, in the same
 * order. A place from the map keeps the point the map has for it, by which it
 * is recognised in Nearby.
 */
export function moveFavourite(list: Favourite[], moved: Favourite, chosen: Position, seat: Position): Favourite[] {
  return list.map((favourite) =>
    favourite === moved
      ? { ...favourite, point: favourite.kind === 'own' ? chosen : favourite.point, seat, picked: true }
      : favourite,
  )
}
