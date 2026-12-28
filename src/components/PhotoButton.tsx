import type { Basemap } from './MapView'

interface Props {
  basemap: Basemap
  onBasemap: (basemap: Basemap) => void
  className?: string
}

/** Lies on a map and says what a tap turns the map into. The choice holds for every map. */
export function PhotoButton({ basemap, onBasemap, className = '' }: Props) {
  const other: Basemap = basemap === 'satellite' ? 'map' : 'satellite'
  return (
    <button type="button" className={`photo-button ${className}`} onClick={() => onBasemap(other)}>
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
        <path
          d="m10 3 7.5 4L10 11 2.5 7 10 3Zm-7 7.5 7 3.7 7-3.7M3 14l7 3.7 7-3.7"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {other === 'satellite' ? 'Satellite' : 'Map'}
    </button>
  )
}
