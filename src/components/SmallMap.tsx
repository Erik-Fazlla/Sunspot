import { useEffect, useRef, useState } from 'react'
import { Marker, type Map as MapLibreMap } from 'maplibre-gl'
import type { Position } from 'geojson'
import { createFlatMap, drawShade, showPhoto } from '../lib/flatMap'
import type { Building } from '../lib/shadow'
import type { Basemap } from './MapView'

interface Props {
  point: Position
  buildings: Building[]
  /** The moment whose shade is drawn. */
  at: Date
  state: 'sun' | 'shade' | 'night'
  basemap: Basemap
  /** What the picture shows, for screen readers. */
  label: string
}

const ZOOM = 17
/** A little more than fits on screen at this zoom. */
const REACH_M = 250

/** A still picture of the streets around one place, with the shade of that moment. */
export function SmallMap({ point, buildings, at, state, basemap, label }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [ready, setReady] = useState(false)
  const satellite = basemap === 'satellite'
  // Plain numbers, so a new but equal point or date does not repaint the shade.
  const [lon, lat] = point
  const time = at.getTime()

  useEffect(() => {
    const options = { center: [lon, lat], zoom: ZOOM, interactive: false }
    const map = createFlatMap(containerRef.current!, options, () => setReady(true))
    mapRef.current = map
    return () => {
      mapRef.current = null
      setReady(false)
      // Browsers allow only a few live maps at once: give this one back.
      map.remove()
    }
    // The map is made once; moves are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The place.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    map.jumpTo({ center: [lon, lat] })
    const dot = document.createElement('div')
    dot.className = `small-map__dot small-map__dot--${state}`
    const marker = new Marker({ element: dot }).setLngLat([lon, lat]).addTo(map)
    return () => {
      marker.remove()
    }
  }, [lon, lat, state])

  useEffect(() => {
    if (ready && mapRef.current) showPhoto(mapRef.current, satellite)
  }, [ready, satellite])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const clear = drawShade(map, { at: new Date(time), centre: [lon, lat], buildings, satellite, reachM: REACH_M })
    return () => {
      // Already gone when the whole map was removed first.
      if (mapRef.current === map) clear()
    }
  }, [ready, time, lon, lat, buildings, satellite])

  return (
    <div className="small-map" role="group" aria-label={label}>
      <div ref={containerRef} className="small-map__canvas" />
    </div>
  )
}
