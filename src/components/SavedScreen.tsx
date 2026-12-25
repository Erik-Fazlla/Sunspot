import { useEffect, useMemo } from 'react'
import type { Position } from 'geojson'
import { useSavedAnswers } from '../hooks/useSavedAnswers'
import type { Favourite, KeepState } from '../lib/favourites'
import type { PlaceView } from '../lib/places'
import { rowWords, savedView, type SavedRow } from '../lib/savedAnswers'
import { setBarsOver } from '../lib/systemBars'

export interface SavedScreenProps {
  favourites: Favourite[]
  /** Where the user is, [lon, lat]; null when unknown. */
  me: Position | null
  /** False while another screen is in front. */
  active: boolean
  offline: boolean
  onOffline: (on: boolean) => void
  keep: KeepState
  storeError: string | null
  basemap: 'map' | 'satellite'
  onBasemap: (basemap: 'map' | 'satellite') => void
  onOpen: (view: PlaceView) => void
  onRemove: (favourite: Favourite) => void
  /** Open the older 3D planner. */
  onPlanner: () => void
}

/** The places the user keeps, each with what the sun does there, and the settings. */
export function SavedScreen({
  favourites,
  me,
  active,
  offline,
  onOffline,
  keep,
  storeError,
  basemap,
  onBasemap,
  onOpen,
  onRemove,
  onPlanner,
}: SavedScreenProps) {
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const { moment, rowFor, retry } = useSavedAnswers(favourites, active, timeZone)

  useEffect(() => {
    if (active) setBarsOver('light')
  }, [active])

  return (
    <main className="saved-screen" hidden={!active}>
      <h1>Saved</h1>
      {favourites.length === 0 ? (
        <p className="saved-screen__none">Open a place and tap Save to keep it here.</p>
      ) : (
        <>
          <p className="saved-screen__when">{moment?.label}</p>
          <ul className="saved-screen__list">
            {favourites.map((favourite) => {
              const row = rowFor(favourite)
              return (
                <li key={favourite.id}>
                  <PlaceRow
                    name={favourite.name}
                    row={row}
                    onTap={() => {
                      if (row?.status === 'ready') onOpen(savedView(favourite, me, row))
                      else if (row) retry(favourite)
                    }}
                  />
                  {/* These rows open no page, which is where a place is otherwise removed. */}
                  {row && !opensPage(row) && (
                    <button
                      type="button"
                      className="saved-screen__remove"
                      aria-label={`Remove ${favourite.name}`}
                      onClick={() => onRemove(favourite)}
                    >
                      Remove
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
      {storeError && (
        <p className="saved-screen__note" role="alert">
          {storeError}
        </p>
      )}

      <h2>Settings</h2>
      <Setting
        name="Work without internet"
        note={offline ? keepNote(keep) : KEEP_NOTE}
        on={offline}
        onChange={onOffline}
      />
      <Setting
        name="Satellite picture"
        note="Instead of the drawn map. Needs internet."
        on={basemap === 'satellite'}
        onChange={(on) => onBasemap(on ? 'satellite' : 'map')}
      />
      <button type="button" className="setting setting--link" onClick={onPlanner}>
        <span className="setting__text">
          <strong>3D map and day planner</strong>
          <span>Any place, any day, any hour</span>
        </span>
        <span aria-hidden="true">→</span>
      </button>
    </main>
  )
}

/** At night there is no sun or shade to open a page about. */
const opensPage = (row: SavedRow) => row.status === 'ready' && row.answer.state !== 'night'

const KEEP_NOTE = 'Keeps your saved places on this phone'

function keepNote(keep: KeepState): string {
  if (keep.status === 'saving') return `Saving… ${Math.floor((keep.done / Math.max(1, keep.total)) * 100)}%`
  return keep.status === 'error' ? keep.message : KEEP_NOTE
}

function PlaceRow({ name, row, onTap }: { name: string; row: SavedRow | null; onTap: () => void }) {
  const { text, tone } = rowWords(row)
  const isNight = row?.status === 'ready' && !opensPage(row)
  return (
    <button type="button" className="saved-row" disabled={isNight} aria-busy={!row} onClick={onTap}>
      <strong>{name}</strong>
      <span className={`saved-row__until saved-row__until--${tone}`}>
        {row ? (
          text
        ) : (
          <>
            <span aria-hidden="true">{text}</span>
            <span className="visually-hidden">Working it out</span>
          </>
        )}
        {row?.status === 'failed' && <span className="visually-hidden">, tap to try again</span>}
      </span>
    </button>
  )
}

interface SettingProps {
  name: string
  note: string
  on: boolean
  onChange: (on: boolean) => void
}

function Setting({ name, note, on, onChange }: SettingProps) {
  return (
    <button type="button" role="switch" aria-checked={on} className="setting" onClick={() => onChange(!on)}>
      <span className="setting__text">
        <strong>{name}</strong>
        <span>{note}</span>
      </span>
      <span className="setting__knob" aria-hidden="true" />
    </button>
  )
}
