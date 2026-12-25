import { useEffect, useMemo, useRef, useState } from 'react'
import { useForecast } from '../hooks/useForecast'
import { useNow } from '../hooks/useNow'
import type { SpotState } from '../hooks/useSpot'
import { answerHere, minutesInTz, type HereAnswer } from '../lib/here'
import { setBarsOver } from '../lib/systemBars'
import { countRight, readStreetChecks, streetChecksText, writeStreetChecks, type Seen, type StreetCheck } from '../lib/streetChecks'
import { hourSunFactor } from '../lib/sunFactor'
import { formatMinutes, todayInTz } from '../lib/time'
import { weatherLabel, type WeatherLabel } from '../lib/weatherLabel'

interface Props {
  state: SpotState
  /** False while another tab is in front. */
  active: boolean
  onLocate: () => void
  /** Let the user mark where they stand on the map. */
  onMark: () => void
}

const SIDE: Record<string, string> = {
  N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west',
}

/** Rougher than this and the position may be across the street. */
const ROUGH_M = 20

function headline(answer: HereAnswer): string {
  if (answer.state === 'night') return 'The sun is down'
  const name = answer.state === 'sun' ? 'Sun' : 'Shade'
  return `${name} until ${answer.until === null ? 'sunset' : formatMinutes(answer.until)}`
}

function detail(answer: HereAnswer): string {
  if (answer.state === 'night') return answer.sunrise ? `It rises at ${answer.sunrise}.` : ''
  if (answer.until === null) return answer.sunset ? `Sunset is at ${answer.sunset}.` : ''
  const side = SIDE[answer.sunSide ?? 'S']
  return answer.state === 'sun'
    ? `Then a building to the ${side} takes it.`
    : `Then the sun reaches you from the ${side}.`
}

const SKY: Partial<Record<WeatherLabel, string>> = {
  'Partly sunny': 'Some cloud now, so the sun may come and go.',
  Overcast: 'The forecast says cloudy now, so shadows may be hard to see.',
  Rainy: 'The forecast says rain is likely now.',
}

/** One question: am I in the sun here, and until when? */
export function HereScreen({ state, active, onLocate, onMark }: Props) {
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

  const [lon, lat] = spot?.point ?? [0, 0]
  const forecast = useForecast(lat, lon, todayInTz(timeZone, now), spot !== null)
  const minutes = minutesInTz(now, timeZone)
  const hour = forecast.status === 'ready' ? forecast.forecast.hours[Math.floor(minutes / 60)] : undefined
  const sky =
    hour && answer && answer.state !== 'night'
      ? SKY[weatherLabel(hourSunFactor(hour, lat, lon, timeZone), hour.precipitationProbability)]
      : undefined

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

  const tone = answer?.state ?? 'plain'
  useEffect(() => {
    if (active) setBarsOver(tone === 'shade' || tone === 'night' ? 'dark' : 'light')
  }, [active, tone])

  // Coming back after a while usually means standing somewhere else.
  const leftAt = useRef<number | null>(null)
  useEffect(() => {
    const onChange = () => {
      if (document.hidden) leftAt.current = Date.now()
      else if (active && spot && leftAt.current !== null && Date.now() - leftAt.current > 60_000) onLocate()
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [active, spot, onLocate])

  return (
    <main className={`here here--${tone}`} hidden={!active}>
      {state.status === 'idle' && (
        <>
          <h1>Sun or shade, where you stand</h1>
          <p className="here__lead">Sunspot finds your spot and tells you how long the sun or the shade will last.</p>
          <div className="here__gap" />
          <button type="button" className="here__main" onClick={onLocate}>
            Find me
          </button>
        </>
      )}

      {(state.status === 'locating' || state.status === 'reading') && (
        <div role="status">
          <h1>{state.status === 'locating' ? 'Finding you…' : 'Looking at the buildings…'}</h1>
          <p className="here__lead">
            {state.status === 'locating' ? 'This can take a few seconds outdoors, longer indoors.' : 'Almost there.'}
          </p>
        </div>
      )}

      {state.status === 'error' && (
        <>
          <h1>No answer yet</h1>
          <p className="here__lead" role="alert">
            {state.message}
          </p>
          <div className="here__gap" />
          <button type="button" className="here__main" onClick={onLocate}>
            Try again
          </button>
          <button type="button" className="here__second" onClick={onMark}>
            Mark my spot on the map
          </button>
        </>
      )}

      {spot && answer && (
        <>
          <p className="here__where">
            {spot.accuracyM === null ? 'The spot you marked' : 'Where you’re standing'}, {formatMinutes(minutes)}
          </p>
          <h1>{headline(answer)}</h1>
          <p className="here__lead">{detail(answer)}</p>
          {sky && <p className="here__note">{sky}</p>}
          {answer.nearEdge && (
            <p className="here__note">You’re a few steps from a shadow’s edge, so this can be off.</p>
          )}
          {(spot.movedOutside || (spot.accuracyM ?? 0) > ROUGH_M) && (
            <p className="here__note">
              {spot.movedOutside
                ? `${spot.accuracyM === null ? 'That spot is' : 'Your phone placed you'} inside a building, so this is for the street beside it.`
                : `Your phone only knows your location to about ${Math.round(spot.accuracyM!)} m.`}
            </p>
          )}
          <button type="button" className="here__link" onClick={onMark}>
            Wrong spot? Mark it on the map
          </button>
          <div className="here__gap" />

          {answer.state === 'night' ? (
            <button type="button" className="here__main" onClick={onLocate}>
              Check again
            </button>
          ) : (
            <section className="here__card" aria-live="polite">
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
        </>
      )}
    </main>
  )
}
