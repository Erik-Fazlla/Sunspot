import { useEffect, useMemo, useRef } from 'react'
import { useSky, type Cloud } from '../hooks/useSky'
import { useSunShare } from '../hooks/useSunShare'
import { analyzePoint } from '../lib/analysis'
import { cloudWords } from '../lib/daySun'
import { minutesInTz, SIDE_NAME } from '../lib/here'
import type { PlaceKind, PlaceView } from '../lib/places'
import { formatMinutes, parseTimeInput, todayInTz } from '../lib/time'
import type { Basemap } from './MapView'
import { SmallMap } from './SmallMap'

interface Props {
  view: PlaceView
  basemap: Basemap
  onBasemap: (basemap: Basemap) => void
  saved: boolean
  onSave: () => void
  onBack: () => void
}

const WHERE: Record<PlaceKind, string> = {
  cafe: 'This is for the street side of the café.',
  park: 'This is for the middle of the park.',
  square: 'This is for the middle of the square.',
  own: 'This is for the spot you chose.',
}

const SKY: Record<Cloud, string> = {
  some: 'Some cloud is forecast, so the sun may come and go.',
  cloudy: 'The forecast is cloudy, so don’t count on real sunshine.',
  rain: 'Rain is likely.',
}

/** One place: what the sun does there from arriving until sunset. */
export function PlacePage({ view, basemap, onBasemap, saved, onSave, onBack }: Props) {
  const { found, buildings, heading, forecastAt } = view
  const { place, point, walk, arrival, answer } = found
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  // Tells a screen reader that a page opened, and what it says.
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  const [skyLon, skyLat] = forecastAt ?? point
  const cloud = useSky(skyLat, skyLon, arrival, timeZone, true)
  const share = useSunShare(forecastAt ?? point, answer, arrival, timeZone)
  const start = minutesInTz(arrival, timeZone)
  const sunset = answer.sunset === null ? 1439 : (parseTimeInput(answer.sunset) ?? 1439)

  const stretches = useMemo(() => {
    const { samples } = analyzePoint(point, buildings, todayInTz(timeZone, arrival), start, sunset, timeZone)
    const merged: { state: 'sun' | 'shade'; minutes: number }[] = []
    for (const { state, duration } of samples) {
      if (state === 'night') continue
      const last = merged.at(-1)
      if (last?.state === state) last.minutes += duration
      else merged.push({ state, minutes: duration })
    }
    return merged
  }, [point, buildings, timeZone, arrival, start, sunset])

  const word = answer.state === 'sun' ? 'Sun' : 'Shade'
  return (
    <div className={`place-page place-page--${answer.state}`}>
      <header>
        <button type="button" className="place-page__back" onClick={onBack}>
          ← Back
        </button>
        <p className="place-page__name">{place.name}</p>
        <h1 ref={title} tabIndex={-1}>
          {word} until {answer.until === null ? 'sunset' : formatMinutes(answer.until)}
        </h1>
      </header>
      <div className="place-page__body">
        <h2>{heading}</h2>
        <div>
          <div
            className="day-bar"
            role="img"
            aria-label={stretches.map(({ state, minutes }) => `${state} for ${minutes} minutes`).join(', then ')}
          >
            {stretches.map(({ state, minutes }, i) => (
              <span key={i} className={`day-bar__${state}`} style={{ flexGrow: minutes }}>
                {minutes / (sunset - start) > 0.22 && (state === 'sun' ? 'Sun' : 'Shade')}
              </span>
            ))}
          </div>
          <div className="day-bar__ends">
            <span>{formatMinutes(start)}</span>
            <span>{formatMinutes(sunset)}</span>
          </div>
        </div>
        {share !== null && <p className="place-page__clouds">{cloudWords(share)}</p>}
        <p>
          {walk !== null && `About ${walk} min walk.`}
          {answer.until !== null &&
            answer.state === 'sun' &&
            ` A building to the ${SIDE_NAME[answer.sunSide ?? 'S']} takes the sun at ${formatMinutes(answer.until)}.`}
          {cloud && (share === null || cloud === 'rain') && ` ${SKY[cloud]}`}
        </p>
        <p className="place-page__small">
          {WHERE[place.kind]}
          {answer.nearEdge && ' A few steps away it may be different.'} Trees and awnings aren’t counted.
        </p>
        <SmallMap
          point={point}
          buildings={buildings}
          at={arrival}
          state={answer.state}
          basemap={basemap}
          onBasemap={onBasemap}
          label={`Where ${place.name} is on the map`}
        />
        <div className="place-page__actions">
          <a
            className="here__main"
            href={`https://www.google.com/maps/dir/?api=1&destination=${point[1].toFixed(6)},${point[0].toFixed(6)}&travelmode=walking`}
            target="_blank"
            rel="noreferrer"
          >
            Walk there
          </a>
          <button type="button" className="here__second" aria-pressed={saved} onClick={onSave}>
            {saved ? 'Saved ✓' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  )
}
