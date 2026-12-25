// The street check: what the app said about a spot against what the user saw.
// Kept on this device only; the user can copy the list to share it.

export type Seen = 'sun' | 'shade'

export interface StreetCheck {
  /** When, as an ISO timestamp. */
  at: string
  lat: number
  lon: number
  /** How well the phone knew its position, in metres; null for a spot marked by hand. */
  accuracyM: number | null
  said: Seen
  saw: Seen
  nearEdge: boolean
}

export const STREET_CHECKS_KEY = 'sunspot:street-checks'

const isSeen = (value: unknown): value is Seen => value === 'sun' || value === 'shade'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Reads the stored list, dropping anything incomplete. */
export function parseStreetChecks(stored: string | null): StreetCheck[] {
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
    const { at, lat, lon, accuracyM, said, saw, nearEdge } = entry
    if (typeof at !== 'string' || !isNumber(lat) || !isNumber(lon) || !isSeen(said) || !isSeen(saw)) return []
    return [{ at, lat, lon, accuracyM: isNumber(accuracyM) ? accuracyM : null, said, saw, nearEdge: nearEdge === true }]
  })
}

export function readStreetChecks(): StreetCheck[] {
  try {
    return parseStreetChecks(window.localStorage.getItem(STREET_CHECKS_KEY))
  } catch {
    return []
  }
}

/** False when the device would not store the list. */
export function writeStreetChecks(checks: StreetCheck[]): boolean {
  try {
    window.localStorage.setItem(STREET_CHECKS_KEY, JSON.stringify(checks))
    return true
  } catch {
    return false
  }
}

export const countRight = (checks: StreetCheck[]) => checks.filter(({ said, saw }) => said === saw).length

/** The list as text, one line per check, for pasting into a message. */
export function streetChecksText(checks: StreetCheck[]): string {
  const lines = checks.map(({ at, lat, lon, accuracyM, said, saw, nearEdge }) =>
    [
      said === saw ? 'right' : 'WRONG',
      `app ${said}`,
      `saw ${saw}`,
      at,
      `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
      accuracyM === null ? 'marked by hand' : `±${Math.round(accuracyM)} m`,
      ...(nearEdge ? ['near an edge'] : []),
    ].join(' | '),
  )
  return [`Sunspot street check: ${countRight(checks)} right of ${checks.length}`, ...lines].join('\n')
}
