import type { SpotState } from '../hooks/useSpot'

interface Props {
  state: SpotState
  title: string
  lead: string
  onLocate: () => void
  /** Let the user mark where they stand on the map. */
  onMark: () => void
}

/** What a screen shows until the app knows where the user is. */
export function FindingSpot({ state, title, lead, onLocate, onMark }: Props) {
  switch (state.status) {
    case 'idle':
      return (
        <>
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
          <h1>{state.status === 'locating' ? 'Finding you…' : 'Looking at the buildings…'}</h1>
          <p className="here__lead">
            {state.status === 'locating' ? 'This can take a few seconds outdoors, longer indoors.' : 'Almost there.'}
          </p>
        </div>
      )
    case 'error':
      return (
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
      )
    case 'ready':
      return null
  }
}
