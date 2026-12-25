// Places the user keeps in the Saved tab. Only on this device.

import type { Position } from 'geojson'
import type { PlaceKind } from './places'

export interface Favourite {
  id: string
  name: string
  kind: PlaceKind
  /** Where the map has the place, [lon, lat]. */
  point: Position
  /** Where the answer is for: a café's street side, open ground in a park or square. */
  seat: Position
}

/** How far the files for use without internet are. */
export type KeepState =
  | { status: 'idle' }
  | { status: 'saving'; done: number; total: number }
  | { status: 'error'; message: string }
