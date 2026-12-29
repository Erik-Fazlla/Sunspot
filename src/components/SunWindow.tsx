import { useState } from 'react'
import type { Position } from 'geojson'
import { useForecast } from '../hooks/useForecast'
import { analyzePoint } from '../lib/analysis'
import { hoursWords, toPercent } from '../lib/daySun'
import { minutesInTz } from '../lib/here'
import type { Building } from '../lib/shadow'
import { getSunTimes } from '../lib/sun'
import { sunInWindow, timesBetween } from '../lib/sunWindow'
import { formatMinutes, todayInTz } from '../lib/time'

interface Props {
  point: Position
  buildings: Building[]
  /** The window starts here, until the user picks another time. */
  arrival: Date
  /** When the sun leaves the spot, which is where the window ends at first; null for sunset. */
  sunEnds: number | null
  /** Where the forecast is taken for. */
  forecastAt: Position
  timeZone: string
}

/** How much sun one spot gets between two times the user can change. */
export function SunWindow({ point, buildings, arrival, sunEnds, forecastAt, timeZone }: Props) {
  const date = todayInTz(timeZone, arrival)
  const isToday = date === todayInTz(timeZone)
  const start = minutesInTz(arrival, timeZone)
  const times = getSunTimes(date, timeZone, point[1], point[0])
  const sunrise = times.sunrise ? minutesInTz(times.sunrise, timeZone) : 0
  const sunset = times.sunset ? minutesInTz(times.sunset, timeZone) : 1439
  const [pickedFrom, setPickedFrom] = useState<number | null>(null)
  const [pickedUntil, setPickedUntil] = useState<number | null>(null)

  // Hours that have passed are of no use.
  const first = isToday ? start : Math.min(start, sunrise)
  const starts = timesBetween(first, sunset, [first, start])
  const from = pickedFrom !== null && starts.includes(pickedFrom) ? pickedFrom : start
  const usualEnd = sunEnds !== null && sunEnds > from && sunEnds < sunset ? sunEnds : sunset
  const ends = timesBetween(from, sunset, [usualEnd, sunset])
  const until = pickedUntil !== null && ends.includes(pickedUntil) ? pickedUntil : usualEnd

  const forecast = useForecast(forecastAt[1], forecastAt[0], date, true)
  const hours = forecast.status === 'ready' ? forecast.forecast.hours : null
  const between = (after: number, before: number) =>
    sunInWindow(analyzePoint(point, buildings, date, after, before, timeZone), hours, forecastAt, timeZone)
  const sun = between(from, until)
  // The bars show the whole rest of the day, with the chosen part standing out.
  const day = between(first, sunset)
  const percent = toPercent(sun.share)
  const isLoading = forecast.status === 'loading'

  return (
    <section className="sun-window" aria-label="Sunlight between two times">
      <h2>How much sun {isToday ? 'today' : 'tomorrow'}?</h2>
      <div className="sun-window__times">
        <label>
          <span>From</span>
          <select value={from} onChange={(event) => setPickedFrom(Number(event.target.value))}>
            {starts.map((at) => (
              <option key={at} value={at}>
                {formatMinutes(at)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Until</span>
          <select value={until} onChange={(event) => setPickedUntil(Number(event.target.value))}>
            {ends.map((at) => (
              <option key={at} value={at}>
                {at === sunset ? `${formatMinutes(at)} (sunset)` : formatMinutes(at)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="sun-window__answer" role="status">
        <strong>{isLoading ? '…' : percent === 0 && sun.share > 0 ? '<5%' : `${percent}%`}</strong>
        <p>
          <b>of full sunlight</b>
          <span>
            {sun.clearMinutes === 0
              ? 'In the shade the whole time'
              : `${hoursWords(sun.clearMinutes)} out of the shade`}
          </span>
          {sun.clearMinutes > 0 && !isLoading && (
            <span>
              {sun.fullMinutes === null
                ? 'No forecast, so clouds aren’t counted'
                : `Worth ${hoursWords(Math.round(sun.fullMinutes))} of full sun after clouds`}
            </span>
          )}
        </p>
      </div>
      <ol className="sun-window__hours" aria-label="Hour by hour">
        {day.hours.map(({ hour, share, clear }) => (
          <li key={hour} className={hour * 60 < until && (hour + 1) * 60 > from ? undefined : 'is-outside'}>
            <span className="sun-window__percent">{isLoading ? '' : `${toPercent(share)}%`}</span>
            <span className="sun-window__bar" aria-hidden="true">
              <span className="is-cloud" style={{ height: isLoading ? 0 : `${(clear - share) * 100}%` }} />
              <span className="is-sun" style={{ height: isLoading ? 0 : `${share * 100}%` }} />
            </span>
            <span className="sun-window__hour">{formatMinutes(hour * 60)}</span>
          </li>
        ))}
      </ol>
      <p className="sun-window__legend" aria-hidden="true">
        <span className="is-sun">Sun</span>
        <span className="is-cloud">Lost to clouds</span>
        <span className="is-shade">Shade</span>
      </p>
    </section>
  )
}
