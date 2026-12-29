import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useForecast } from '../hooks/useForecast'
import { useNow } from '../hooks/useNow'
import { useSky } from '../hooks/useSky'
import type { SpotState } from '../hooks/useSpot'
import { useStoredChoice } from '../hooks/useStoredBoolean'
import { sunNote, sunShare } from '../lib/daySun'
import type { Surroundings } from '../lib/nearbyBuildings'
import {
  firstChoice,
  placesWorthIt,
  timeChoices,
  type PlaceAnswer,
  type PlaceKind,
  type PlaceView,
} from '../lib/places'
import { setBarsOver } from '../lib/systemBars'
import { formatMinutes, todayInTz } from '../lib/time'
import { FindingSpot } from './FindingSpot'
import type { Basemap } from './MapView'
import { PlacesMap } from './PlacesMap'
import { Sheet } from './Sheet'

interface Props {
  state: SpotState
  /** What is in walking distance of the user; null until read. */
  around: Surroundings | null
  /** The surroundings could not be read. */
  failed: boolean
  retry: () => void
  /** False while another screen is in front. */
  active: boolean
  basemap: Basemap
  onBasemap: (basemap: Basemap) => void
  onLocate: () => void
  onMark: () => void
  onOpen: (view: PlaceView) => void
}

type Want = 'sun' | 'shade'

const KIND: Record<PlaceKind, string> = { cafe: 'Café', park: 'Park', square: 'Square', own: 'Your place' }
const CAFES_AT_A_TIME = 12
/** "Now" moves on in steps, so the list does not reshuffle while it is being read. */
const NOW_STEP_MS = 5 * 60_000

const untilTime = ({ answer }: PlaceAnswer) => (answer.until === null ? 'sunset' : formatMinutes(answer.until))
const untilLabel = (found: PlaceAnswer) => `until ${untilTime(found)}`

/** Where near me is it sunny (or shady), and until when? */
export function NearbyScreen({ state, around, failed, retry, active, basemap, onBasemap, onLocate, onMark, onOpen }: Props) {
  const now = useNow()
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const me = state.status === 'ready' ? state.spot.point : null
  const [want, setWant] = useStoredChoice<Want>('sunspot:want', 'sun', ['sun', 'shade'])

  const nowStep = Math.floor(now.getTime() / NOW_STEP_MS) * NOW_STEP_MS
  const choices = useMemo(() => (me ? timeChoices(new Date(nowStep), me, timeZone) : []), [me, nowStep, timeZone])
  const [picked, setPicked] = useState<string | null>(null)
  // A picked hour that has passed is no longer offered.
  const choice = choices.find(({ value }) => value === picked) ?? firstChoice(choices)
  const onTheWay = choice?.value === 'now'
  const atMs = onTheWay ? nowStep : Number(choice?.value ?? nowStep)
  const at = useMemo(() => new Date(atMs), [atMs])

  /** How much of the map the list covers, in pixels. */
  const [covered, setCovered] = useState(0)
  const bar = useRef<HTMLDivElement>(null)
  const [cafes, setCafes] = useState(CAFES_AT_A_TIME)
  // Everything the list depends on; a list for another question is not shown.
  const question = useMemo(
    () => (around && me && choice ? { around, me, at, onTheWay, want, cafes, timeZone } : null),
    // `choice` only matters through `at` and `onTheWay`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [around, me, at, onTheWay, want, cafes, timeZone, choice === null],
  )
  const [result, setResult] = useState<{ question: typeof question; found: PlaceAnswer[]; more: boolean } | null>(null)
  useEffect(() => {
    if (!question) return
    let cancelled = false
    void placesWorthIt(question.around.places, question.around, question.me, question, () => cancelled).then((list) => {
      if (list && !cancelled) setResult({ question, ...list })
    })
    return () => {
      cancelled = true
    }
  }, [question])
  const list = result && result.question === question ? result : null

  const cloud = useSky(me?.[1] ?? 0, me?.[0] ?? 0, at, timeZone, me !== null && choice !== null)

  // One forecast for everything in walking distance.
  const forecast = useForecast(me?.[1] ?? 0, me?.[0] ?? 0, todayInTz(timeZone, at), me !== null && choice !== null)
  const hours = forecast.status === 'ready' ? forecast.forecast.hours : null
  const sunAt = useCallback(
    ({ answer, arrival }: PlaceAnswer) => {
      if (!me || !hours) return null
      const share = sunShare(answer, arrival, hours, me, timeZone)
      return share === null ? null : sunNote(share)
    },
    [me, hours, timeZone],
  )

  /** "now", "at 15:00 or "tomorrow at 12:00". */
  const when = onTheWay ? 'now' : (choice?.label.replace('Tomorrow ', 'tomorrow at ').replace(/^(\d)/, 'at $1') ?? '')
  const openPlace = (found: PlaceAnswer) => {
    if (!around) return
    onOpen({
      found,
      buildings: around.buildings,
      forecastAt: me ?? undefined,
    })
  }

  useEffect(() => {
    if (active) setBarsOver('light')
  }, [active])

  if (!me) {
    return (
      <main className="here here--plain" hidden={!active}>
        <FindingSpot
          state={state}
          title="Where’s the sun near you?"
          lead="Sunspot finds cafés, parks and squares in walking distance that are in the sun, or in the shade, and tells you until when."
          onLocate={onLocate}
          onMark={onMark}
        />
      </main>
    )
  }

  return (
    <main className={`nearby${active ? '' : ' is-away'}`}>
      <div className="nearby__map">
        {around && (
          <PlacesMap
            me={me}
            found={list?.found ?? NONE}
            buildings={around.buildings}
            at={at}
            want={want}
            basemap={basemap}
            onBasemap={onBasemap}
            covered={covered}
            bar={bar}
            untilLabel={untilLabel}
            sunLabel={sunAt}
            onOpen={openPlace}
          />
        )}
      </div>
      <div ref={bar} className="nearby__bar">
        <div className="nearby__want" role="group" aria-label="What are you after?">
          {(['sun', 'shade'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={`is-${option}`}
              aria-pressed={want === option}
              onClick={() => setWant(option)}
            >
              {option === 'sun' ? 'Sun' : 'Shade'}
            </button>
          ))}
        </div>
        {choice && (
          <select
            className="nearby__time"
            aria-label="When"
            value={choice.value}
            onChange={(event) => setPicked(event.target.value)}
          >
            {choices.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </div>

      <Sheet
        busy={!list && !failed}
        onCovered={setCovered}
        header={
          <h1 role={!list && !failed ? 'status' : undefined}>
            {failed
              ? 'No list yet'
              : !list
                ? 'Looking around you…'
                : list.found.length === 0
                  ? `No ${want} nearby ${when}`
                  : `In the ${want} ${when}, closest first`}
          </h1>
        }
      >
        {failed && (
          <div role="alert">
            <p>The map around you could not be loaded. Check the connection and try again.</p>
            <button type="button" className="here__second" onClick={retry}>
              Try again
            </button>
          </div>
        )}
        {!failed && list?.found.length === 0 && (
          <p>Nothing within a 13 minute walk has {want} for long enough. Try another time.</p>
        )}
        {!failed && list && list.found.length > 0 && (
          <>
            {/* Clouds are on each row. */}
            {cloud === 'rain' && want === 'sun' && <p>But rain is likely.</p>}
            <ul>
              {list.found.map((found) => (
                <li key={found.place.id}>
                  <button type="button" onClick={() => openPlace(found)}>
                    <span className="nearby__place">
                      <strong>{found.place.name}</strong>
                      <span>
                        {KIND[found.place.kind]}, {found.walk} min walk
                      </span>
                      {sunAt(found) && <strong className="nearby__sun">{sunAt(found)}</strong>}
                    </span>
                    <span className="nearby__until">
                      <span>until</span>
                      <strong>{untilTime(found)}</strong>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {list.more && (
              <button type="button" className="here__second" onClick={() => setCafes((n) => n + CAFES_AT_A_TIME)}>
                Show more cafés
              </button>
            )}
          </>
        )}
      </Sheet>
    </main>
  )
}

/** One empty list, so the map is not redrawn for every new one. */
const NONE: PlaceAnswer[] = []
