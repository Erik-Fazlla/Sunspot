// "Stay in the sun longer": one place in walking distance where the sun
// outlasts the spot the user stands on. Pure logic; when to look for it is in
// useStayLonger.ts.

import type { Position } from 'geojson'
import { answerPlace, distanceM, NEARBY_M, type Around, type NearbyPlace, type PlaceAnswer } from './places'
import { parseTimeInput } from './time'

/** With this much extra sun a place is good enough, and the closest such place wins. */
const GOOD_GAIN_MIN = 30
/** Less extra sun than this is not worth getting up for. */
export const LEAST_GAIN_MIN = 15
/** City centres have hundreds of cafés in reach; past this many in the sun, a better one is unlikely. */
const MAX_SUNNY_CAFES = 40

/** Hand the screen back this often while working, so it never freezes. */
const WORK_MS = 12
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Minutes after midnight when the sun leaves a place; without a sunset, the end of the day. */
export function sunEnd({ answer }: PlaceAnswer): number {
  return answer.until ?? (answer.sunset === null ? null : parseTimeInput(answer.sunset)) ?? 1440
}

/**
 * Where to go for more sun when it ends at `until` (minutes after midnight)
 * where the user stands: the closest place that gains half an hour, else the
 * one that gains most. Null when nothing gains enough, or when `cancelled`
 * turns true because the question has changed.
 */
export async function stayLonger(
  places: NearbyPlace[],
  around: Around,
  from: Position,
  when: { at: Date; until: number; timeZone: string },
  cancelled: () => boolean = () => false,
): Promise<PlaceAnswer | null> {
  const inReach = places
    .map((place) => ({ place, metres: distanceM(from, place.point) }))
    .filter(({ metres }) => metres <= NEARBY_M)
    .sort((a, b) => a.metres - b.metres)
  let best: PlaceAnswer | null = null
  let bestEnd = when.until + LEAST_GAIN_MIN - 1
  let cafes = 0
  let since = performance.now()
  for (const { place } of inReach) {
    if (place.kind === 'cafe' && cafes >= MAX_SUNNY_CAFES) continue
    if (performance.now() - since > WORK_MS) {
      await breathe()
      if (cancelled()) return null
      since = performance.now()
    }
    const found = answerPlace(place, from, around, when.at, true, when.timeZone, 'sun')
    if (!found) continue
    if (place.kind === 'cafe') cafes++
    const end = sunEnd(found)
    if (end > bestEnd) {
      best = found
      bestEnd = end
    }
    // Good enough, or in the sun until sunset: nowhere farther away does better.
    if (end - when.until >= GOOD_GAIN_MIN || found.answer.until === null) break
  }
  return cancelled() ? null : best
}
