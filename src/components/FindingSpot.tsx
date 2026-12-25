import type { SpotState } from '../hooks/useSpot'

interface Props {
  state: SpotState
  title: string
  lead: string
  onLocate: () => void
  /** Let the user mark where they stand on the map. */
  onMark: () => void
}

/** An empty sky; the sun runs over it while the app is busy. */
function SkyWaiting({ busy = false }: { busy?: boolean }) {
  return (
    <svg className={`sky-waiting${busy ? ' is-busy' : ''}`} viewBox="0 0 360 150" aria-hidden="true">
      <path d="M22 134A158 118 0 0 1 338 134" />
      <circle r="20" cx="180" cy="16" />
    </svg>
  )
}

/** What a screen shows until the app knows where the user is. */
export function FindingSpot({ state, title, lead, onLocate, onMark }: Props) {
  switch (state.status) {
    case 'idle':
      return (
        <>
          <SkyWaiting />
          <h1>{title}</h1>
          <p className="here__lead">{lead}</p>
          <div className="here__gap" />
          <button type="button" className="here__main" onClick={onLocate}>
            Find me
          </button>
        </>
      )
    case 'locating':
    case 'reading':
      return (
        <div role="status">
          <SkyWaiting busy />
          <h1>{state.status === 'locating' ? 'Finding you…' : 'Looking at the buildings…'}</h1>
          <p className="here__lead">
            {state.status === 'locating' ? 'This can take a few seconds outdoors, longer indoors.' : 'Almost there.'}
          </p>
        </div>
      )
    case 'error':
      return (
        <>
          <SkyWaiting />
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
      )
    case 'ready':
      return null
  }
}
