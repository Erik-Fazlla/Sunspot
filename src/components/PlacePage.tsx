import { useEffect, useMemo, useRef } from 'react'
import { useSky, type Cloud } from '../hooks/useSky'
import { useSunShare } from '../hooks/useSunShare'
import { sunNote } from '../lib/daySun'
import { answerHere, SIDE_NAME } from '../lib/here'
import type { PlaceKind, PlaceView } from '../lib/places'
import { withoutTrees } from '../lib/shadow'
import { formatMinutes } from '../lib/time'
import type { Basemap } from './MapView'
import { SmallMap } from './SmallMap'
import { SunWindow } from './SunWindow'

interface Props {
  view: PlaceView
  basemap: Basemap
  onBasemap: (basemap: Basemap) => void
  saved: boolean
  onSave: () => void
  /** Show the exact spot on the map; only for a saved place. */
  onMove?: () => void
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
export function PlacePage({ view, basemap, onBasemap, saved, onSave, onMove, onBack }: Props) {
  const { found, buildings, forecastAt } = view
  const { place, point, walk, arrival, answer } = found
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  // Tells a screen reader that a page opened, and what it says.
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  const [skyLon, skyLat] = forecastAt ?? point
  const cloud = useSky(skyLat, skyLon, arrival, timeZone, true)
  const share = useSunShare(forecastAt ?? point, answer, arrival, timeZone)

  const hasTrees = buildings.some(({ canopy }) => canopy)
  // Leaves fall and trees are felled, so when trees decide, it also says what the buildings alone do.
  const bare = useMemo(() => {
    if (answer.shadedBy !== 'tree') return null
    const { state, until } = answerHere(point, withoutTrees(buildings), arrival, timeZone)
    return `${state === 'sun' ? 'sun' : 'shade'} until ${until === null ? 'sunset' : formatMinutes(until)}`
  }, [answer, point, buildings, arrival, timeZone])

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
        {share !== null && <p className="place-page__share">{sunNote(share)} until then</p>}
      </header>
      <div className="place-page__body">
        <SunWindow
          point={point}
          buildings={buildings}
          arrival={arrival}
          sunEnds={answer.state === 'sun' ? answer.until : null}
          forecastAt={forecastAt ?? point}
          timeZone={timeZone}
        />
        <p>
          {walk !== null && `About ${walk} min walk.`}
          {answer.until !== null &&
            answer.state === 'sun' &&
            ` A ${answer.shadedBy ?? 'building'} to the ${SIDE_NAME[answer.sunSide ?? 'S']} takes the sun at ${formatMinutes(answer.until)}.`}
          {answer.state === 'shade' && answer.shadedBy === 'tree' && ' The shade comes from trees.'}
          {bare && ` If they’re bare or gone: ${bare}.`}
          {cloud && (share === null || cloud === 'rain') && ` ${SKY[cloud]}`}
        </p>
        <p className="place-page__small">
          {place.picked ? WHERE.own : WHERE[place.kind]}
          {answer.nearEdge && ' A few steps away it may be different.'}{' '}
          {hasTrees
            ? 'Trees are seen from satellite photos that can be a few years old. Awnings aren’t counted.'
            : 'Trees couldn’t be loaded, so only buildings are counted.'}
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
        {onMove && (
          <button type="button" className="here__second" onClick={onMove}>
            Not the exact spot? Move it
          </button>
        )}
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
