import { useCallback, useEffect, useState } from 'react'
import type { Position } from 'geojson'
import { surroundings, type Surroundings } from '../lib/nearbyBuildings'

type Result = { me: Position; around?: Surroundings; failed?: boolean }

/** The places and buildings in walking distance of a spot. Read once per spot. */
export function useSurroundings(me: Position | null) {
  const [result, setResult] = useState<Result | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!me) return
    let cancelled = false
    surroundings(me[1], me[0]).then(
      (around) => {
        if (!cancelled) setResult({ me, around })
      },
      (error: unknown) => {
        console.error('[nearby]', error)
        if (!cancelled) setResult({ me, failed: true })
      },
    )
    return () => {
      cancelled = true
    }
  }, [me, attempt])

  const retry = useCallback(() => {
    setResult(null)
    setAttempt((n) => n + 1)
  }, [])
  // An answer for the previous spot is not an answer for this one.
  const current = result && result.me === me ? result : null
  return { around: current?.around ?? null, failed: current?.failed ?? false, retry }
}
