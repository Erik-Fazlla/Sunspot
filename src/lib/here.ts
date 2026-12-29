// "Here": is the spot the user stands on in the sun now, and until when?
// Pure geometry and clock arithmetic; finding the user is in location.ts and
// fetching the buildings in nearbyBuildings.ts.

import type { Position } from 'geojson'
import { MAX_SHADOW_LENGTH_M, STEP_MINUTES } from './constants'
import type { SampleState } from './analysis'
import { isPointInShade, metersToDegrees, pointInRing, whatShades, type Building } from './shadow'
import { compassPoint, getSunPosition, getSunTimes } from './sun'
import { addDays, formatTimeInTz, todayInTz, tzOffsetMinutes, zonedToUtc } from './time'

/** "SW" -> "south-west", for sentences. */
export const SIDE_NAME: Record<string, string> = {
  N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west',
}

export interface HereAnswer {
  state: SampleState
  /** Minutes after midnight when it changes, or null when it lasts until the sun goes down. */
  until: number | null
  /** Where the sun stands at that change, e.g. "SW"; null without a change. */
  sunSide: string | null
  /** What takes the sun: now when in the shade, else at that change. */
  shadedBy?: 'building' | 'tree'
  /** Clock times, e.g. "17:11"; null during polar day or night. */
  sunset: string | null
  /** The next sunrise: today's before dawn, else tomorrow's. */
  sunrise: string | null
  /** Sun and shade lie within a few steps of each other here. */
  nearEdge: boolean
}

/** Minutes after midnight at `instant`, on the clock of `timeZone`. */
export function minutesInTz(instant: Date, timeZone: string): number {
  const local = Math.floor(instant.getTime() / 60000) + tzOffsetMinutes(instant, timeZone)
  return ((local % 1440) + 1440) % 1440
}

/** The buildings that could shade a point: those within reach of the longest shadow counted. */
function withinReach([lon, lat]: Position, buildings: Building[]): Building[] {
  const reach = metersToDegrees(MAX_SHADOW_LENGTH_M, MAX_SHADOW_LENGTH_M, lat)
  return buildings.filter(
    ({ bbox }) =>
      bbox[2] >= lon - reach.dLon &&
      bbox[0] <= lon + reach.dLon &&
      bbox[3] >= lat - reach.dLat &&
      bbox[1] <= lat + reach.dLat,
  )
}

const DIRECTIONS = 16

/** Points on a circle of `radiusM` around a point. */
function circle([lon, lat]: Position, radiusM: number, count = DIRECTIONS): Position[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * 2 * Math.PI
    const { dLon, dLat } = metersToDegrees(radiusM * Math.sin(angle), radiusM * Math.cos(angle), lat)
    return [lon + dLon, lat + dLat]
  })
}

export const isInside = (point: Position, buildings: Building[]) =>
  buildings.some(
    ({ bbox, ring }) =>
      point[0] >= bbox[0] && point[0] <= bbox[2] && point[1] >= bbox[1] && point[1] <= bbox[3] && pointInRing(point, ring),
  )

/** How far a phone's position may be moved to get out of a building, in metres. */
const STEP_OUT_LIMIT_M = 40

/**
 * Between tall buildings a phone often reports a position inside one. The
 * shade rules ignore the building a point stands in, so that position would
 * get a rooftop's answer. This returns the nearest open ground instead, or the
 * point itself when it is already outside (or no open ground is near).
 */
export function openGround(point: Position, buildings: Building[]): { point: Position; moved: boolean } {
  const near = withinReach(point, buildings)
  if (!isInside(point, near)) return { point, moved: false }
  for (let radius = 1; radius <= STEP_OUT_LIMIT_M; radius++) {
    const free = circle(point, radius).find((candidate) => !isInside(candidate, near))
    if (free) return { point: free, moved: true }
  }
  return { point, moved: false }
}

/** A step or two: closer to a shadow's edge than this, the answer can be off. */
const EDGE_M = 6

/** What the sun does at `point` at the moment `now`, and when that changes. */
export function answerHere(point: Position, buildings: Building[], now: Date, timeZone: string): HereAnswer {
  const [lon, lat] = point
  const date = todayInTz(timeZone, now)
  const start = minutesInTz(now, timeZone)
  const near = withinReach(point, buildings)
  const sunAt = (minutes: number) => getSunPosition(zonedToUtc(date, minutes, timeZone), lat, lon)
  const stateAt = (minutes: number, where: Position = point): SampleState => {
    const sun = sunAt(minutes)
    if (sun.altitudeRad <= 0) return 'night'
    return isPointInShade(where, near, sun) ? 'shade' : 'sun'
  }

  const { sunrise, sunset } = getSunTimes(date, timeZone, lat, lon)
  const beforeDawn = sunrise !== null && now < sunrise
  const nextSunrise = beforeDawn ? sunrise : getSunTimes(addDays(date, 1), timeZone, lat, lon).sunrise
  const clock = (instant: Date | null) => (instant ? formatTimeInTz(instant, timeZone) : null)
  const state = stateAt(start)
  const answer: HereAnswer = {
    state,
    until: null,
    sunSide: null,
    sunset: clock(sunset),
    sunrise: clock(nextSunrise),
    nearEdge: false,
  }
  if (state === 'night') return answer

  answer.nearEdge = circle(point, EDGE_M, 8).some((spot) => !isInside(spot, near) && stateAt(start, spot) !== state)
  const blocker = (minutes: number) => whatShades(point, near, sunAt(minutes)) ?? undefined
  if (state === 'shade') answer.shadedBy = blocker(start)
  const other: SampleState = state === 'sun' ? 'shade' : 'sun'
  for (let minutes = start + STEP_MINUTES; minutes < 1440; minutes += STEP_MINUTES) {
    const next = stateAt(minutes)
    if (next === 'night') break
    // A gap or a chimney-thin shadow that is gone by the next step is not a change.
    if (next !== other || stateAt(minutes + STEP_MINUTES) === state) continue
    let first = minutes
    while (first - 1 > start && stateAt(first - 1) === other) first--
    answer.until = first
    answer.sunSide = compassPoint(sunAt(first).bearingDeg)
    if (state === 'sun') answer.shadedBy = blocker(first)
    break
  }
  return answer
}
