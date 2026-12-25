// What the Saved tab says about each place: the moment it is about, the words
// on a row, and what opens on a tap. Loading and timing are in useSavedAnswers.ts.

import type { Position } from 'geojson'
import type { Favourite } from './favourites'
import type { HereAnswer } from './here'
import { distanceM, firstChoice, timeChoices, walkMinutes, type PlaceAnswer, type PlaceView } from './places'
import type { Building } from './shadow'
import { formatMinutes } from './time'

/** The moment the whole list is about. */
export interface SavedMoment {
  at: Date
  /** The present, not a coming midday. */
  isNow: boolean
  /** Above the list, e.g. "Right now" or "Tomorrow at 12:00". */
  label: string
}

/** How one place stands. No row yet means it is still being worked out. */
export type SavedRow =
  | { status: 'ready'; answer: HereAnswer; moment: SavedMoment; buildings: Building[] }
  | { status: 'failed' }

/** "Now" moves on in steps, as in Nearby, so the list is not worked out again all the time. */
const NOW_STEP_MS = 5 * 60_000
/** An answer about "now" may stay on screen this long while the next one is worked out. */
const STALE_MS = 2 * NOW_STEP_MS
/** Nobody thinks of a longer way as a walk. */
const WALK_LIMIT_MIN = 60

export const nowStep = (now: Date) => Math.floor(now.getTime() / NOW_STEP_MS) * NOW_STEP_MS

/** Now while the sun is up, otherwise the coming midday: the same rule as Nearby. */
export function savedMoment(now: Date, point: Position, timeZone: string): SavedMoment {
  const at = new Date(nowStep(now))
  const choice = firstChoice(timeChoices(at, point, timeZone))
  // Without a sunrise or sunset (far north) there are no choices; the present always has an answer.
  if (!choice || choice.value === 'now') return { at, isNow: true, label: 'Right now' }
  const label = choice.label.startsWith('Tomorrow ') ? choice.label.replace(' ', ' at ') : `At ${choice.label}`
  return { at: new Date(Number(choice.value)), isNow: false, label }
}

/**
 * Same place, same answer: the parts of a favourite the answer depends on. A
 * place removed and saved again elsewhere under the same id is another one.
 */
export const placeKey = ({ id, point, seat }: Favourite) => [id, ...point, ...seat].join('|')

/**
 * May an answer for `had` stay on screen under the heading for `wanted`? Yes
 * when "now" only moved on a step; never this evening's answer under "Tomorrow
 * at 12:00", or one from hours ago.
 */
export function mayStillShow(had: SavedMoment, wanted: SavedMoment): boolean {
  const apart = Math.abs(had.at.getTime() - wanted.at.getTime())
  return had.isNow === wanted.isNow && apart <= (wanted.isNow ? STALE_MS : 0)
}

/** A saved place in the form the place page takes. */
export function savedAnswer(favourite: Favourite, me: Position | null, answer: HereAnswer, at: Date): PlaceAnswer {
  const { id, name, kind, point, seat } = favourite
  const walk = me ? walkMinutes(distanceM(me, point)) : null
  return {
    place: { id, name, kind, point },
    point: seat,
    walk: walk !== null && walk <= WALK_LIMIT_MIN ? walk : null,
    answer,
    arrival: at,
  }
}

/** The heading over the bar on the opened page. */
export const savedHeading = ({ isNow, label }: Pick<SavedMoment, 'isNow' | 'label'>) =>
  `From ${isNow ? 'now' : label.replace(/^At /, '').replace('Tomorrow', 'tomorrow')} until sunset`

/** The page a ready row opens. */
export function savedView(
  favourite: Favourite,
  me: Position | null,
  { answer, moment, buildings }: Extract<SavedRow, { status: 'ready' }>,
): PlaceView {
  return { found: savedAnswer(favourite, me, answer, moment.at), buildings, heading: savedHeading(moment) }
}

export interface RowWords {
  text: string
  tone: 'sun' | 'shade' | 'none'
}

/** The words on the right of a row. */
export function rowWords(row: SavedRow | null): RowWords {
  if (!row) return { text: '…', tone: 'none' }
  if (row.status === 'failed') return { text: 'No map', tone: 'none' }
  const { state, until } = row.answer
  if (state === 'night') return { text: 'The sun is down', tone: 'none' }
  const end = until === null ? 'sunset' : formatMinutes(until)
  return { text: `${state === 'sun' ? 'Sun' : 'Shade'} until ${end}`, tone: state }
}
