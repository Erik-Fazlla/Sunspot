import { useEffect, useMemo, useState } from 'react'
import type { Position } from 'geojson'
import { useSky } from '../hooks/useSky'
import { useForecast } from '../hooks/useForecast'
import { useNow } from '../hooks/useNow'
import type { SpotState } from '../hooks/useSpot'
import { useStayLonger } from '../hooks/useStayLonger'
import { cloudWords, daySun, hoursWords, stretchAt, sunThroughClouds } from '../lib/daySun'
import { answerHere, minutesInTz, SIDE_NAME, type HereAnswer } from '../lib/here'
import type { Surroundings } from '../lib/nearbyBuildings'
import type { PlaceView } from '../lib/places'
import { setBarsOver } from '../lib/systemBars'
import { countRight, readStreetChecks, streetChecksText, writeStreetChecks, type Seen, type StreetCheck } from '../lib/streetChecks'
import { hourSunFactor } from '../lib/sunFactor'
import { addDays, formatMinutes, todayInTz, zonedToUtc } from '../lib/time'
import { FindingSpot } from './FindingSpot'
import type { Basemap } from './MapView'
import { SkyArc } from './SkyArc'
import { SmallMap } from './SmallMap'

interface Props {
  state: SpotState
  /** What is in walking distance; null until loaded, or when loading failed. */
  around: Surroundings | null
  /** False while another tab is in front. */
  active: boolean
  basemap: Basemap
  onBasemap: (basemap: Basemap) => void
  onLocate: () => void
  /** Let the user mark where they stand on the map. */
  onMark: () => void
  /** Keep the spot the user stands on. */
  onKeep: (point: Position) => void
  /** Open one place in full. */
  onOpen: (view: PlaceView) => void
}

/** The map is painted again only when the dragged sun rests this long. */
const REST_MS = 120

/** Rougher than this and the position may be across the street. */
const ROUGH_M = 20

/** Always two lines, so the arc below stays put while the sun is dragged. */
type Headline = [string, string]

function headline(answer: HereAnswer): Headline {
  if (answer.state === 'night') return ['The sun', 'is down']
  const name = answer.state === 'sun' ? 'Sun' : 'Shade'
  return [`${name} until`, answer.until === null ? 'sunset' : formatMinutes(answer.until)]
}

function detail(answer: HereAnswer): string {
  if (answer.state === 'night') return answer.sunrise ? `It rises at ${answer.sunrise}.` : ''
  if (answer.until === null) return answer.sunset ? `Sunset is at ${answer.sunset}.` : ''
  const side = SIDE_NAME[answer.sunSide ?? 'S']
  return answer.state === 'sun'
    ? `Then a building to the ${side} takes it.`
    : `Then the sun reaches you from the ${side}.`
}

/** One question: am I in the sun here, and until when? */
export function HereScreen({ state, around, active, basemap, onBasemap, onLocate, onMark, onKeep, onOpen }: Props) {
  const now = useNow()
  // The user is standing here, so the phone's own clock is the right one.
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const spot = state.status === 'ready' ? state.spot : null
  // Whole minutes: the answer is only worked out again when the clock moves on.
  const minute = Math.floor(now.getTime() / 60000)
  const answer = useMemo(
    () => (spot ? answerHere(spot.point, spot.buildings, new Date(minute * 60000), timeZone) : null),
    [spot, minute, timeZone],
  )

  const longer = useStayLonger(spot, answer, around, now, timeZone, active)

  const [lon, lat] = spot?.point ?? [0, 0]
  const minutes = minutesInTz(now, timeZone)
  const cloud = useSky(lat, lon, now, timeZone, spot !== null && answer?.state !== 'night')
  const sky = cloud && {
    some: 'Some cloud now, so the sun may come and go.',
    cloudy: 'The forecast says cloudy now, so shadows may be hard to see.',
    rain: 'The forecast says rain is likely now.',
  }[cloud]

  // The day the arc is about: once the sun is down for good, tomorrow.
  const isTomorrow = answer?.state === 'night' && minutes >= 12 * 60
  const today = todayInTz(timeZone, now)
  const date = isTomorrow ? addDays(today, 1) : today
  const day = useMemo(
    () => (spot ? daySun(spot.point, spot.buildings, date, timeZone) : null),
    [spot, date, timeZone],
  )
  /** An hour the user dragged the sun to; null is now. */
  const [pick, setPick] = useState<{ spot: typeof spot; date: string; minutes: number } | null>(null)
  const picked = active && day && pick?.spot === spot && pick.date === date ? pick.minutes : null
  const setPicked = (at: number | null) => setPick(at === null ? null : { spot, date, minutes: at })
  const shown = picked !== null && day ? stretchAt(day, picked) : null
  // What the clouds do to that sun.
  const forecast = useForecast(lat, lon, date, spot !== null)
  const share = useMemo(() => {
    if (!spot || !day || forecast.status !== 'ready') return null
    const { hours } = forecast.forecast
    if (picked === null || shown?.state !== 'sun') return sunThroughClouds(day, hours, spot.point, timeZone)
    const hour = hours[Math.floor(picked / 60)]
    return hour ? hourSunFactor(hour, spot.point[1], spot.point[0], timeZone) : null
  }, [spot, day, forecast, picked, shown, timeZone])
  const clouds =
    share !== null
      ? cloudWords(share, shown?.state === 'sun' ? formatMinutes(picked!) : undefined)
      : forecast.status === 'error' && day && day.sunMinutes > 0
        ? 'No forecast, so clouds are not counted'
        : null
  const firstSun = day?.stretches.find((stretch) => stretch.state === 'sun')
  const dayName = isTomorrow ? 'tomorrow' : 'today'
  const words = (answer: HereAnswer): Headline => {
    if (shown) return [`In the ${shown.state}`, `at ${formatMinutes(picked!)}`]
    if (answer.state !== 'night' || !day) return headline(answer)
    return firstSun ? [`Sun ${dayName}`, `from ${formatMinutes(firstSun.from)}`] : ['No sun', dayName]
  }

  const step = Math.floor(now.getTime() / 300_000) * 300_000
  const mapMs = picked === null ? step : zonedToUtc(date, picked, timeZone).getTime()
  const [restedMs, setRestedMs] = useState(mapMs)
  useEffect(() => {
    const timer = setTimeout(() => setRestedMs(mapMs), REST_MS)
    return () => clearTimeout(timer)
  }, [mapMs])
  const mapAt = useMemo(() => new Date(restedMs), [restedMs])
  // The map starts after the screen has been drawn, so opening this tab is instant.
  const [mapWanted, setMapWanted] = useState(false)
  useEffect(() => {
    if (!active || mapWanted) return
    const timer = setTimeout(() => setMapWanted(true), 250)
    return () => clearTimeout(timer)
  }, [active, mapWanted])

  const [checks, setChecks] = useState<StreetCheck[]>(readStreetChecks)
  // The check made at this spot, if any; a new spot asks again.
  const [answered, setAnswered] = useState<{ spot: typeof spot; check: StreetCheck } | null>(null)
  const current = spot && answered?.spot === spot ? answered.check : null
  const [note, setNote] = useState<string | null>(null)

  const keep = (next: StreetCheck[]) => {
    setChecks(next)
    setNote(writeStreetChecks(next) ? null : 'This phone would not store the answer; it is lost when the app closes.')
  }
  const record = (saw: Seen) => {
    if (!spot || !answer || answer.state === 'night') return
    const check: StreetCheck = {
      at: new Date().toISOString(),
      lat,
      lon,
      accuracyM: spot.accuracyM,
      said: answer.state,
      saw,
      nearEdge: answer.nearEdge,
    }
    keep([...checks, check])
    setAnswered({ spot, check })
  }
  const undo = () => {
    keep(checks.slice(0, -1))
    setAnswered(null)
  }
  const copy = () => {
    const done = () => setNote('Copied. Paste it into a message.')
    navigator.clipboard?.writeText(streetChecksText(checks)).then(done, () => setNote('The list could not be copied.'))
  }

  const tone = shown?.state ?? answer?.state ?? 'plain'
  useEffect(() => {
    if (active) setBarsOver(tone === 'shade' || tone === 'night' ? 'dark' : 'light')
  }, [active, tone])

  return (
    <main className={`here here--${tone}`} hidden={!active}>
      <FindingSpot
        state={state}
        title="Sun or shade, where you stand"
        lead="Sunspot finds your spot and tells you how long the sun or the shade will last."
        onLocate={onLocate}
        onMark={onMark}
      />

      {spot && answer && (
        <>
          <div className="here__sky">
            <div className="here__top">
              <p className="here__where">
                {picked === null
                  ? `${spot.accuracyM === null ? 'Your marked spot' : 'Right here'}, ${formatMinutes(minutes)}`
                  : isTomorrow
                    ? 'Tomorrow'
                    : 'Today'}
              </p>
              {picked === null ? (
                <button type="button" className="here__chip" onClick={onLocate}>
                  Find me again
                </button>
              ) : (
                <button type="button" className="here__chip" onClick={() => setPicked(null)}>
                  Back to now
                </button>
              )}
            </div>
            <h1>
              {words(answer)[0]} <span>{words(answer)[1]}</span>
            </h1>
            <p className="here__lead">
              {shown
                ? `From ${formatMinutes(shown.from)} to ${shown.until === day!.set ? 'sunset' : formatMinutes(shown.until)}.`
                : detail(answer)}
            </p>
            {day && (
              <SkyArc
                day={day}
                minutes={picked ?? (answer.state === 'night' ? null : minutes)}
                onPick={setPicked}
                spoken={shown ? `${formatMinutes(picked!)}, in the ${shown.state}` : 'Now'}
              >
                <strong>{day.sunMinutes === 0 ? 'No sun' : hoursWords(day.sunMinutes)}</strong>
                <span>
                  {day.sunMinutes === 0 ? 'here' : 'without clouds,'} {dayName}
                </span>
              </SkyArc>
            )}
            {day && day.sunMinutes > 0 && <p className="here__clouds">{clouds}</p>}
            {day && <p className="here__hint">Drag the sun to see another hour</p>}
          </div>

          <div className="here__sheet">
            {(sky || answer.nearEdge || spot.movedOutside || (spot.accuracyM ?? 0) > ROUGH_M) && (
              <ul className="here__notes">
                {sky && <li>{sky}</li>}
                {answer.nearEdge && <li>You’re a few steps from a shadow’s edge, so this can be off.</li>}
                {spot.movedOutside ? (
                  <li>
                    {spot.accuracyM === null ? 'That spot is' : 'Your phone placed you'} inside a building, so this is
                    for the street beside it.
                  </li>
                ) : (
                  (spot.accuracyM ?? 0) > ROUGH_M && (
                    <li>Your phone only knows your location to about {Math.round(spot.accuracyM!)} m.</li>
                  )
                )}
              </ul>
            )}
            {longer && around && picked === null && (
              <button
                type="button"
                className="stay-longer"
                onClick={() =>
                  onOpen({
                    found: longer,
                    buildings: around.buildings,
                    heading: 'From when you get there until sunset',
                  })
                }
              >
                <span>Stay in the sun longer</span>
                <strong>
                  {longer.place.name}, until{' '}
                  {longer.answer.until === null ? 'sunset' : formatMinutes(longer.answer.until)}{' '}
                  <span aria-hidden="true">→</span>
                </strong>
              </button>
            )}
            <div className="here__map">
              {mapWanted && (
                <SmallMap
                  point={spot.point}
                  buildings={spot.buildings}
                  at={mapAt}
                  state={shown?.state ?? answer.state}
                  basemap={basemap}
                  onBasemap={onBasemap}
                  label="The streets around you, with the shade"
                />
              )}
            </div>
            <div className="here__pair">
              <button type="button" className="here__second" onClick={() => onKeep(spot.point)}>
                Save this spot
              </button>
              <button type="button" className="here__second" onClick={onMark}>
                Wrong spot?
              </button>
            </div>

            {answer.state !== 'night' && picked === null && (
              <section className="here__check" aria-live="polite">
              {current ? (
                <>
                  <h2>{current.said === current.saw ? 'The app got this one right.' : 'The app got this one wrong.'}</h2>
                  <button type="button" className="here__second" onClick={onLocate}>
                    Check another spot
                  </button>
                </>
              ) : (
                <>
                  <h2>Look around: what do you see?</h2>
                  <div className="here__pair">
                    <button type="button" className="here__saw here__saw--sun" onClick={() => record('sun')}>
                      I’m in sun
                    </button>
                    <button type="button" className="here__saw here__saw--shade" onClick={() => record('shade')}>
                      I’m in shade
                    </button>
                  </div>
                </>
              )}
              <div className="here__tally">
                <span>
                  {checks.length > 0
                    ? `${countRight(checks)} right out of ${checks.length} checked`
                    : 'Your answer shows how far to trust the app.'}
                </span>
                {current ? (
                  <button type="button" onClick={undo}>
                    Undo
                  </button>
                ) : (
                  checks.length > 0 && (
                    <button type="button" onClick={copy}>
                      Copy list
                    </button>
                  )
                )}
              </div>
              {note && <p className="here__small" role="status">{note}</p>}
              </section>
            )}
          </div>
        </>
      )}
    </main>
  )
}
