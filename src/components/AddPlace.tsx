import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Position } from 'geojson'
import { answerHere, openGround } from '../lib/here'
import { buildingsAround } from '../lib/nearbyBuildings'
import { ownPlace, type PlaceAnswer } from '../lib/places'
import { rowWords, savedMoment } from '../lib/savedAnswers'
import type { Building } from '../lib/shadow'
import { withinLimit } from '../lib/wait'
import type { LngLat } from './MapView'
import { SearchBox } from './SearchBox'

interface Props {
  /** Where the map is; a search prefers places around it. */
  near: LngLat
  /** The chosen spot, also shown on the map; null until chosen. */
  point: LngLat | null
  /** A search result: move the map there and choose it. */
  onFound: (point: LngLat, label: string) => void
  onLocate: () => void
  locating: boolean
  locateMessage: string | null
  /** The name of the saved place being moved; without it a new place is added. */
  moving: string | null
  onSave: (found: Pick<PlaceAnswer, 'place' | 'point'>) => void
  onCancel: () => void
}

type Ground = { of: LngLat; status: 'ready'; buildings: Building[]; at: Date } | { of: LngLat; status: 'failed' }

const NAME_LIMIT = 40

/** Choose a spot of your own on the map behind, name it, and keep it. */
export function AddPlace({ near, point, onFound, onLocate, locating, locateMessage, moving, onSave, onCancel }: Props) {
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const [name, setName] = useState(moving ?? '')
  const [attempt, setAttempt] = useState(0)
  const [ground, setGround] = useState<Ground | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!point) return
    let cancelled = false
    withinLimit(buildingsAround(point.lat, point.lon)).then(
      (buildings) => {
        if (!cancelled) setGround({ of: point, status: 'ready', buildings, at: new Date() })
      },
      (error: unknown) => {
        console.error('[own place]', error)
        if (!cancelled) setGround({ of: point, status: 'failed' })
      },
    )
    return () => {
      cancelled = true
    }
  }, [point, attempt])

  // What is known about another spot says nothing about this one.
  const known = ground && ground.of === point ? ground : null
  const spot = useMemo(() => {
    if (!point || known?.status !== 'ready') return null
    const chosen: Position = [point.lon, point.lat]
    const { point: seat, moved } = openGround(chosen, known.buildings)
    const moment = savedMoment(known.at, chosen, timeZone)
    const answer = answerHere(seat, known.buildings, moment.at, timeZone)
    const { text } = rowWords({ status: 'ready', answer, moment, buildings: known.buildings })
    return { chosen, seat, moved, words: `${moment.label}: ${text.charAt(0).toLowerCase()}${text.slice(1)}` }
  }, [point, known, timeZone])

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      input.current?.focus()
      return
    }
    if (spot) onSave({ place: ownPlace(name, spot.chosen), point: spot.seat })
  }

  return (
    <section className="add-place" aria-label="Add a place">
      <header>
        <h2>{moving ? `Move ${moving}` : point ? 'Name this place' : 'Add a place'}</h2>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </header>
      {point ? (
        <form onSubmit={save}>
          {moving === null ? (
            <input
              ref={input}
              type="text"
              value={name}
              maxLength={NAME_LIMIT}
              placeholder="For example, Grandma’s balcony"
              aria-label="Name"
              autoComplete="off"
              enterKeyHint="done"
              onChange={(event) => setName(event.target.value)}
            />
          ) : (
            <p className="add-place__hint">Tap the exact spot on the map.</p>
          )}
          <p role="status">
            {known?.status === 'failed' ? (
              <>
                The buildings here could not be loaded.{' '}
                <button
                  type="button"
                  onClick={() => {
                    setGround(null)
                    setAttempt((n) => n + 1)
                  }}
                >
                  Try again
                </button>
              </>
            ) : spot ? (
              `${spot.words}.${spot.moved ? ' That is inside a building, so this is for the ground beside it.' : ''}`
            ) : (
              'Working out the sun here…'
            )}
          </p>
          <button type="submit" className="here__main" disabled={!spot}>
            {moving === null ? 'Save' : 'Save this spot'}
          </button>
          {moving === null && <p className="add-place__hint">Tap the map to move the pin.</p>}
        </form>
      ) : (
        <>
          <SearchBox
            near={near}
            onSelect={({ lat, lon, label }) => {
              setName(label.split(',')[0].slice(0, NAME_LIMIT))
              onFound({ lat, lon }, label)
            }}
            onLocate={onLocate}
            locating={locating}
            locateMessage={locateMessage}
          />
          <p className="add-place__hint">Or tap the exact spot on the map.</p>
        </>
      )}
    </section>
  )
}
