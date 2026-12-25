// Places worth walking to, read from the same map tiles as the buildings:
// cafés, parks and squares. No extra service, and it works in saved areas
// without a connection. Fetching is in nearbyPlaces.ts.

import type { Position } from 'geojson'
import { answerHere, isInside, minutesInTz, openGround, type HereAnswer } from './here'
import { isPointInShade, metersToDegrees, type Building } from './shadow'
import { getSunPosition, getSunTimes } from './sun'
import { addDays, formatMinutes, parseTimeInput, todayInTz, zonedToUtc } from './time'

/** `own` is a spot the user chose and named; the others come from the map. */
export type PlaceKind = 'cafe' | 'park' | 'square' | 'own'

export interface NearbyPlace {
  id: string
  name: string
  kind: PlaceKind
  point: Position
}

/** A piece of street, as [lon, lat, lon, lat]. */
export type Street = [number, number, number, number]

/** What the tiles say about a point of interest or a named street. */
export interface PlaceFeature {
  layer: 'poi' | 'street'
  name: unknown
  class: unknown
  points: Position[]
}

const SQUARE_NAME = /^(πλατεία|πλατεια|πλ\.|plateia|platia)\s|\bsquare$/iu
const PARK_CLASSES = new Set(['park', 'garden'])

const METERS_PER_DEG_LAT = 111_320

export function distanceM([lonA, latA]: Position, [lonB, latB]: Position): number {
  const east = (lonB - lonA) * METERS_PER_DEG_LAT * Math.cos((latA * Math.PI) / 180)
  return Math.hypot(east, (latB - latA) * METERS_PER_DEG_LAT)
}

/** Streets wind: the walk is about this much longer than the straight line. */
const DETOUR = 1.3
const WALK_M_PER_MIN = 80

export const walkMinutes = (metres: number) => Math.max(1, Math.round((metres * DETOUR) / WALK_M_PER_MIN))

/** The same name closer than this is the same place, seen in two tiles. */
const SAME_CAFE_M = 30
const SAME_AREA_M = 250
/** Two spots of the user's own can be on either side of a street. */
const SAME_OWN_M = 3
const SAME_M: Record<PlaceKind, number> = { cafe: SAME_CAFE_M, park: SAME_AREA_M, square: SAME_AREA_M, own: SAME_OWN_M }

const nameKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/^πλ\.\s*/, 'πλατεια ')
    .trim()

/**
 * Is this the same place on the ground? Ids are not enough: the middle of a
 * square moves a little with the map tiles it was worked out from.
 */
export function isSamePlace(a: Pick<NearbyPlace, 'name' | 'kind' | 'point'>, b: Pick<NearbyPlace, 'name' | 'kind' | 'point'>): boolean {
  return (
    a.kind === b.kind &&
    nameKey(a.name) === nameKey(b.name) &&
    distanceM(a.point, b.point) < SAME_M[a.kind]
  )
}

/** A spot the user chose on the map, under the name they gave it. */
export function ownPlace(name: string, point: Position): NearbyPlace {
  const id = `own:${nameKey(name)}@${point[1].toFixed(5)},${point[0].toFixed(5)}`
  return { id, name: name.trim(), kind: 'own', point }
}

/**
 * The named cafés, parks and squares among the features. Many squares are not
 * on the map as a place at all, only as the name of the streets around them;
 * the middle of those streets is then the middle of the square.
 */
export function placesFrom(features: PlaceFeature[]): NearbyPlace[] {
  const places: NearbyPlace[] = []
  const byName = new Map<string, NearbyPlace[]>()
  const add = (name: string, kind: PlaceKind, point: Position) => {
    const key = nameKey(name)
    const known = byName.get(key) ?? []
    const reach = kind === 'cafe' ? SAME_CAFE_M : SAME_AREA_M
    if (known.some((other) => distanceM(other.point, point) < reach)) return
    const place = { id: `${key}@${point[1].toFixed(4)},${point[0].toFixed(4)}`, name: name.trim(), kind, point }
    byName.set(key, [...known, place])
    places.push(place)
  }

  const around = new Map<string, { name: string; points: Position[] }>()
  for (const { layer, name, class: kind, points } of features) {
    if (typeof name !== 'string' || !name.trim() || points.length === 0) continue
    const isSquare = SQUARE_NAME.test(name.trim())
    if (layer === 'street') {
      if (!isSquare) continue
      const group = around.get(nameKey(name)) ?? { name, points: [] }
      group.points.push(...points.filter((point) => !group.points[0] || distanceM(group.points[0], point) < SAME_AREA_M))
      around.set(nameKey(name), group)
    } else if (kind === 'cafe') {
      add(name, 'cafe', points[0])
    } else if (typeof kind === 'string' && (PARK_CLASSES.has(kind) || (kind === 'attraction' && isSquare))) {
      add(name, isSquare ? 'square' : 'park', points[0])
    }
  }
  // Last, so a square that is on the map as a place keeps its own point.
  for (const { name, points } of around.values()) {
    const lons = points.map(([lon]) => lon)
    const lats = points.map(([, lat]) => lat)
    const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2
    add(name, 'square', [middle(lons), middle(lats)])
  }
  return places
}

/** How far a café's tables may be from the point the map gives for it. */
const FRONT_LIMIT_M = 40
/** Tables stand this far from the wall. */
const FROM_WALL_M = 2

/**
 * Where a café's outside tables would be. The map marks a café inside its
 * building; its front is toward the nearest street, not toward whatever wall
 * happens to be closest, which is often a back yard.
 */
export function frontOf(point: Position, buildings: Building[], streets: Street[]): Position {
  if (!isInside(point, buildings)) return point
  const [lon, lat] = point
  const perDeg = metersToDegrees(1, 1, lat)
  let nearest = FRONT_LIMIT_M
  let toward: [number, number] | null = null
  for (const [lonA, latA, lonB, latB] of streets) {
    // In metres, with the café at the origin.
    const ax = (lonA - lon) / perDeg.dLon
    const ay = (latA - lat) / perDeg.dLat
    const dx = (lonB - lonA) / perDeg.dLon
    const dy = (latB - latA) / perDeg.dLat
    const length = dx * dx + dy * dy
    const along = length === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length))
    const x = ax + along * dx
    const y = ay + along * dy
    const distance = Math.hypot(x, y)
    if (distance < nearest && distance > 0) {
      nearest = distance
      toward = [x / distance, y / distance]
    }
  }
  if (toward) {
    const at = (metres: number): Position => [
      lon + toward[0] * metres * perDeg.dLon,
      lat + toward[1] * metres * perDeg.dLat,
    ]
    for (let metres = 1; metres <= nearest; metres++) {
      if (isInside(at(metres), buildings)) continue
      const tables = at(metres + FROM_WALL_M)
      return isInside(tables, buildings) ? at(metres) : tables
    }
  }
  return openGround(point, buildings).point
}

export interface PlaceAnswer {
  place: NearbyPlace
  /** Where the answer is for. */
  point: Position
  /** Minutes on foot; null when the user's position is unknown or too far away to walk from. */
  walk: number | null
  /** What the sun does there when the user arrives. */
  answer: HereAnswer
  /** The moment that is. */
  arrival: Date
}

/** One place opened in full. */
export interface PlaceView {
  found: PlaceAnswer
  buildings: Building[]
  /** Above the bar that runs until sunset, e.g. "From now until sunset". */
  heading: string
  /** Where the list took its forecast for, so that the page says the same. */
  forecastAt?: Position
}

/** The sun or shade must last at least this long after arriving to be worth the walk. */
export const WORTH_MIN = 15

export interface Around {
  buildings: Building[]
  streets: Street[]
}

/**
 * What one place is like when the user gets there: at `at`, or after the walk
 * when they set off then. Null when it is not `want` on arrival, which is
 * quick to see; finding out until when is not.
 */
export function answerPlace(
  place: NearbyPlace,
  from: Position,
  { buildings, streets }: Around,
  at: Date,
  onTheWay: boolean,
  timeZone: string,
  want?: 'sun' | 'shade',
): PlaceAnswer | null {
  const walk = walkMinutes(distanceM(from, place.point))
  const near = buildingsNear(place.point, buildings)
  const point = place.kind === 'cafe' ? frontOf(place.point, near, streets) : openGround(place.point, near).point
  const arrival = onTheWay ? new Date(at.getTime() + walk * 60_000) : at
  if (want) {
    const sun = getSunPosition(arrival, point[1], point[0])
    if (sun.altitudeRad <= 0 || isPointInShade(point, near, sun) !== (want === 'shade')) return null
  }
  return { place, point, walk, arrival, answer: answerHere(point, near, arrival, timeZone) }
}

/** Buildings close enough to matter, a little beyond the longest shadow. */
function buildingsNear([lon, lat]: Position, buildings: Building[]): Building[] {
  const { dLon, dLat } = metersToDegrees(350, 350, lat)
  return buildings.filter(
    ({ bbox }) => bbox[2] >= lon - dLon && bbox[0] <= lon + dLon && bbox[3] >= lat - dLat && bbox[1] <= lat + dLat,
  )
}

/** Is this what the user is after, and for long enough after arriving? */
export function isWorthIt({ answer, arrival }: PlaceAnswer, want: 'sun' | 'shade', timeZone: string): boolean {
  if (answer.state !== want) return false
  const end = answer.until ?? (answer.sunset === null ? null : parseTimeInput(answer.sunset))
  return end === null || end - minutesInTz(arrival, timeZone) >= WORTH_MIN
}

/** Farther than this is not "nearby": about a 13 minute walk. */
export const NEARBY_M = 800

/** Hand the screen back this often while working, so it never freezes. */
const WORK_MS = 12
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * The places worth walking to, closest first. Cafés are everywhere in a city
 * centre and would push out all else, so only the closest `cafes` are listed;
 * every park and square in reach is. `more` says cafés were left out. Resolves
 * to null when `cancelled` turns true, because the user asked something else.
 */
export async function placesWorthIt(
  places: NearbyPlace[],
  around: Around,
  from: Position,
  when: { at: Date; onTheWay: boolean; want: 'sun' | 'shade'; timeZone: string; cafes: number },
  cancelled: () => boolean = () => false,
): Promise<{ found: PlaceAnswer[]; more: boolean } | null> {
  const inReach = places
    .map((place) => ({ place, metres: distanceM(from, place.point) }))
    .filter(({ metres }) => metres <= NEARBY_M)
    .sort((a, b) => a.metres - b.metres)
  const found: PlaceAnswer[] = []
  let cafes = 0
  let more = false
  let since = performance.now()
  for (const { place } of inReach) {
    if (place.kind === 'cafe' && cafes >= when.cafes) {
      more = true
      continue
    }
    if (performance.now() - since > WORK_MS) {
      await breathe()
      if (cancelled()) return null
      since = performance.now()
    }
    const result = answerPlace(place, from, around, when.at, when.onTheWay, when.timeZone, when.want)
    if (!result || !isWorthIt(result, when.want, when.timeZone)) continue
    found.push(result)
    if (place.kind === 'cafe') cafes++
  }
  return cancelled() ? null : { found, more }
}

export interface TimeChoice {
  /** "now", or the moment as milliseconds. */
  value: string
  label: string
}

/**
 * The moments the user can ask about: now, while the sun is up, then every
 * full hour of daylight today and tomorrow.
 */
export function timeChoices(now: Date, [lon, lat]: Position, timeZone: string): TimeChoice[] {
  const today = todayInTz(timeZone, now)
  const choices: TimeChoice[] = []
  for (const day of [0, 1]) {
    const date = addDays(today, day)
    const { sunrise, sunset } = getSunTimes(date, timeZone, lat, lon)
    if (!sunrise || !sunset) continue
    if (day === 0 && now >= sunrise && now < sunset) choices.push({ value: 'now', label: 'Now' })
    for (let hour = 0; hour < 24; hour++) {
      const at = zonedToUtc(date, hour * 60, timeZone)
      // Within the last minutes of light there is no time left to sit anywhere.
      if (at <= now || at <= sunrise || at.getTime() > sunset.getTime() - WORTH_MIN * 60_000) continue
      choices.push({ value: String(at.getTime()), label: `${day === 0 ? '' : 'Tomorrow '}${formatMinutes(hour * 60)}` })
    }
  }
  return choices
}

/** What to show first: now, or at night the coming midday. */
export function firstChoice(choices: TimeChoice[]): TimeChoice | null {
  return choices.find(({ value }) => value === 'now') ?? choices.find(({ label }) => label.endsWith('12:00')) ?? choices[0] ?? null
}
