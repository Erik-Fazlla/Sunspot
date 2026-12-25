import { useEffect, useMemo, useRef, useState } from 'react'
import type { HereAnswer } from '../lib/here'
import type { Surroundings } from '../lib/nearbyBuildings'
import type { PlaceAnswer } from '../lib/places'
import { LEAST_GAIN_MIN, stayLonger, sunEnd } from '../lib/stayLonger'
import type { Spot } from './useSpot'

/** The question moves on in steps, so the suggestion does not change while it is being read. */
const STEP_MS = 5 * 60_000

/** A place where the sun lasts longer than at `spot`; null while searching, or when there is none. */
export function useStayLonger(
  spot: Spot | null,
  answer: HereAnswer | null,
  around: Surroundings | null,
  now: Date,
  timeZone: string,
  active: boolean,
): PlaceAnswer | null {
  const until = answer?.state === 'sun' ? answer.until : null
  const step = Math.floor(now.getTime() / STEP_MS) * STEP_MS
  const question = useMemo(
    () => (spot && around ? { from: spot.point, around, at: new Date(step), timeZone } : null),
    [spot, around, step, timeZone],
  )
  const [result, setResult] = useState<{ question: typeof question; found: PlaceAnswer | null } | null>(null)
  // Leaving the screen and coming back does not ask the same question again.
  const done = useRef<typeof question>(null)

  useEffect(() => {
    if (!question || !active || until === null || done.current === question) return
    let cancelled = false
    const { from, around, at, timeZone } = question
    void stayLonger(around.places, around, from, { at, until, timeZone }, () => cancelled).then((found) => {
      if (cancelled) return
      done.current = question
      setResult({ question, found })
    })
    return () => {
      cancelled = true
    }
  }, [question, active, until])

  // The last suggestion for this spot stays until the next one is ready; one from
  // before the app slept does not.
  const asked = result?.question
  const isCurrent =
    !!asked &&
    !!question &&
    asked.from === question.from &&
    asked.around === question.around &&
    question.at.getTime() - asked.at.getTime() <= STEP_MS
  const found = isCurrent ? result.found : null
  // The sun here may since have turned out to last longer, which leaves nothing to gain.
  return found && until !== null && sunEnd(found) - until >= LEAST_GAIN_MIN ? found : null
}
