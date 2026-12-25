import type { ReactNode } from 'react'
import type { DaySun } from '../lib/daySun'
import { formatMinutes } from '../lib/time'

interface Props {
  day: DaySun
  /** Where the sun is drawn, in minutes after midnight; null until an hour is picked at night. */
  minutes: number | null
  onPick: (minutes: number) => void
  /** What the picked moment is like, for screen readers. */
  spoken: string
  /** Under the arc. */
  children: ReactNode
}

const LEFT = 22
const RIGHT = 338
const GROUND = 134
const HEIGHT = 108
const STEP = 5

const xAt = (part: number) => LEFT + part * (RIGHT - LEFT)
const yAt = (part: number) => GROUND - HEIGHT * Math.sin(Math.PI * part)

function arc(from: number, until: number): string {
  const pieces = Math.max(1, Math.ceil((until - from) * 48))
  return Array.from({ length: pieces + 1 }, (_, i) => {
    const part = from + ((until - from) * i) / pieces
    return `${i === 0 ? 'M' : 'L'}${xAt(part).toFixed(1)} ${yAt(part).toFixed(1)}`
  }).join('')
}

/** The sun's way over this spot, bright where it gets through. Drag the sun to look at another hour. */
export function SkyArc({ day, minutes, onPick, spoken, children }: Props) {
  const { rise, set, stretches } = day
  const partOf = (at: number) => Math.min(1, Math.max(0, (at - rise) / (set - rise)))
  const sun = minutes === null ? 0 : partOf(minutes)
  return (
    <div className="sky-arc">
      <svg viewBox="0 0 360 150" aria-hidden="true">
        <path className="sky-arc__ground" d={`M4 ${GROUND}H356`} />
        {stretches.map(({ from, until, state }) => (
          <path key={from} className={`sky-arc__${state}`} d={arc(partOf(from), partOf(until))} />
        ))}
        <g
          className={`sky-arc__disc${minutes === null ? ' is-down' : ''}`}
          transform={`translate(${xAt(sun).toFixed(1)} ${yAt(sun).toFixed(1)})`}
        >
          <circle className="sky-arc__glow" r="26" />
          <circle className="sky-arc__body" r="15" />
        </g>
      </svg>
      <div className="sky-arc__inside">{children}</div>
      <input
        type="range"
        min={Math.ceil(rise / STEP) * STEP}
        max={Math.floor((set - 1) / STEP) * STEP}
        step={STEP}
        value={minutes ?? rise}
        aria-label="Look at another hour"
        aria-valuetext={spoken}
        onChange={(event) => onPick(Number(event.target.value))}
      />
      <div className="sky-arc__ends" aria-hidden="true">
        <span>{formatMinutes(rise)}</span>
        <span>{formatMinutes(Math.min(set, 1439))}</span>
      </div>
    </div>
  )
}
