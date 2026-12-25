import { useEffect, useMemo } from 'react'
import type { Position } from 'geojson'
import { useSavedAnswers } from '../hooks/useSavedAnswers'
import { useSunShare } from '../hooks/useSunShare'
import type { SunAlerts } from '../hooks/useSunAlerts'
import { cloudNote } from '../lib/daySun'
import type { Favourite, KeepState } from '../lib/favourites'
import type { PlaceView } from '../lib/places'
import { rowWords, savedView, type SavedRow } from '../lib/savedAnswers'
import { EVENING_MIN } from '../lib/sunAlerts'
import { hasWidget } from '../lib/sunWidget'
import { setBarsOver } from '../lib/systemBars'
import { formatMinutes, parseTimeInput, todayInTz, addDays } from '../lib/time'
import { WidgetPlaces } from './WidgetPlaces'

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
  alerts: SunAlerts
  /** The places chosen for the home-screen widget; empty for the newest. */
  widgetChoice: string[]
  onWidgetChoice: (choice: string[]) => void
  basemap: 'map' | 'satellite'
  onBasemap: (basemap: 'map' | 'satellite') => void
  onOpen: (view: PlaceView) => void
  onRemove: (favourite: Favourite) => void
  /** Choose a place on the map. */
  onAdd: () => void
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
  alerts,
  widgetChoice,
  onWidgetChoice,
  basemap,
  onBasemap,
  onOpen,
  onRemove,
  onAdd,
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
        <p className="saved-screen__none">Open a place in Nearby and tap Save, or add one of your own.</p>
      ) : (
        <>
          <p className="saved-screen__when">{moment?.label}</p>
          <ul className="saved-screen__list">
            {favourites.map((favourite) => {
              const row = rowFor(favourite)
              return (
                <li key={favourite.id}>
                  <PlaceRow
                    favourite={favourite}
                    row={row}
                    timeZone={timeZone}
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
      <button type="button" className="here__second saved-screen__add" onClick={onAdd}>
        Add your own place
      </button>
      {storeError && (
        <p className="saved-screen__note" role="alert">
          {storeError}
        </p>
      )}

      <h2>Settings</h2>
      {alerts.state.status !== 'unavailable' && (
        <Setting
          name="Daily sun plan"
          note={alertNote(alerts, favourites.length, timeZone)}
          on={alerts.on}
          onChange={(on) => void alerts.turn(on)}
        />
      )}
      {alerts.on && (
        <label className="setting setting--time">
          <span className="setting__text">
            <strong>Send it at</strong>
            <span>{alerts.time >= EVENING_MIN ? 'With the next day’s sun.' : 'With that day’s sun.'} Can come up to an hour later.</span>
          </span>
          <input
            type="time"
            value={formatMinutes(alerts.time)}
            onChange={(event) => {
              const minutes = parseTimeInput(event.target.value)
              if (minutes !== null) alerts.setTime(minutes)
            }}
          />
        </label>
      )}
      {/* With one place there is nothing to choose. */}
      {hasWidget() && favourites.length > 1 && (
        <WidgetPlaces favourites={favourites} choice={widgetChoice} onChoice={onWidgetChoice} />
      )}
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

function alertNote({ state }: SunAlerts, places: number, timeZone: string): string {
  switch (state.status) {
    case 'blocked':
      return 'Allow notifications for Sunspot in your phone’s settings first'
    case 'planning':
      return 'Working it out…'
    case 'error':
      return 'Could not make the plan. Open the app again with internet.'
    case 'ready': {
      if (places === 0) return 'Save a place first'
      if (!state.next) return 'No sun at your saved places this week'
      const day = todayInTz(timeZone, state.next.at)
      const today = todayInTz(timeZone)
      if (day === today) return 'Next message: today'
      if (day === addDays(today, 1)) return 'Next message: tomorrow'
      return `Next message: ${new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone }).format(state.next.at)}`
    }
    default:
      return 'One message a day: when your saved places get sun'
  }
}

interface PlaceRowProps {
  favourite: Favourite
  row: SavedRow | null
  timeZone: string
  onTap: () => void
}

/** Any moment will do while there is no answer: nothing is asked for it. */
const NO_MOMENT = new Date(0)

function PlaceRow({ favourite, row, timeZone, onTap }: PlaceRowProps) {
  const ready = row?.status === 'ready' ? row : null
  const share = useSunShare(favourite.seat, ready?.answer ?? null, ready?.moment.at ?? NO_MOMENT, timeZone)
  const { text, tone } = rowWords(row)
  const isNight = row?.status === 'ready' && !opensPage(row)
  return (
    <button type="button" className="saved-row" disabled={isNight} aria-busy={!row} onClick={onTap}>
      <span className="saved-row__name">
        <strong>{favourite.name}</strong>
        {share !== null && <span>{cloudNote(share)}</span>}
      </span>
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
