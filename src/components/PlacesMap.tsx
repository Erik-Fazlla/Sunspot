import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { LngLatBounds, Marker, type Map as MapLibreMap } from 'maplibre-gl'
import type { Position } from 'geojson'
import { createFlatMap, drawShade, showPhoto } from '../lib/flatMap'
import type { PlaceAnswer } from '../lib/places'
import type { Building } from '../lib/shadow'
import type { Basemap } from './MapView'
import { PhotoButton } from './PhotoButton'

interface Props {
  me: Position
  found: PlaceAnswer[]
  buildings: Building[]
  /** The moment whose shade is drawn. */
  at: Date
  want: 'sun' | 'shade'
  /** The drawn map, or a satellite photo under the shade. */
  basemap: Basemap
  onBasemap: (basemap: Basemap) => void
  /** Pixels at the bottom that lie under the list. */
  covered: number
  untilLabel: (found: PlaceAnswer) => string
  onOpen: (found: PlaceAnswer) => void
}

/** Walking distance: how far around the user shade is drawn. */
const REACH_M = 500
/** The closest places shown when the map opens; the rest are a pinch away. */
const IN_VIEW = 8
/** A pin with a time on it, in pixels, with a little air around it. */
const PIN = { width: 104, height: 50 }

/** Where the places on the list are, seen from above with the shade of that moment. */
export function PlacesMap({ me, found, buildings, at, want, basemap, onBasemap, covered, untilLabel, onOpen }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [ready, setReady] = useState(false)
  const satellite = basemap === 'satellite'
  const latest = useRef({ untilLabel, onOpen })
  const coveredNow = useRef(covered)
  useEffect(() => {
    coveredNow.current = covered
    latest.current = { untilLabel, onOpen }
  })

  useEffect(() => {
    const options = { center: me, zoom: 16, interactive: true }
    const map = createFlatMap(containerRef.current!, options, () => setReady(true))
    mapRef.current = map
    return () => {
      mapRef.current = null
      setReady(false)
      map.remove()
    }
    // The map is made once; moves are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep what matters in the part of the map that can be seen. Only a slide of the
  // list is followed smoothly: any other move of the map would cut that short.
  const isPlaced = useRef(false)
  useEffect(() => {
    const padding = { top: 0, right: 0, bottom: covered, left: 0 }
    if (isPlaced.current) mapRef.current?.easeTo({ padding, duration: 300 })
    else mapRef.current?.setPadding(padding)
    isPlaced.current = covered > 0
  }, [covered])

  // The user.
  useEffect(() => {
    if (!mapRef.current) return
    const dot = document.createElement('div')
    dot.className = 'me-dot'
    const marker = new Marker({ element: dot }).setLngLat([me[0], me[1]]).addTo(mapRef.current)
    return () => {
      marker.remove()
    }
  }, [me])

  useEffect(() => {
    if (ready && mapRef.current) showPhoto(mapRef.current, satellite)
  }, [ready, satellite])

  // The shade, painted once per moment for everything in walking distance.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const clear = drawShade(map, { at, centre: me, buildings, satellite, reachM: REACH_M })
    return () => {
      // Already gone when the whole map was removed first.
      if (mapRef.current === map) clear()
    }
  }, [ready, at, me, buildings, satellite])

  // The places. Pins that would cover a closer place's pin shrink to a dot.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const pins = found.map((entry) => {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = `place-pin place-pin--${want}`
      element.textContent = latest.current.untilLabel(entry)
      element.setAttribute('aria-label', `${entry.place.name}, ${want} ${element.textContent}`)
      element.addEventListener('click', (event) => {
        event.stopPropagation()
        latest.current.onOpen(entry)
      })
      const position: [number, number] = [entry.point[0], entry.point[1]]
      return { element, position, marker: new Marker({ element, anchor: 'center' }).setLngLat(position).addTo(map) }
    })
    const declutter = () => {
      const taken: { x: number; y: number }[] = []
      const self = map.project([me[0], me[1]])
      for (const { element, position } of pins) {
        const spot = map.project(position)
        const free =
          !taken.some(({ x, y }) => Math.abs(x - spot.x) < PIN.width && Math.abs(y - spot.y) < PIN.height) &&
          // Never over the user's own dot.
          (Math.abs(self.x - spot.x) > PIN.width / 2 + 10 || Math.abs(self.y - spot.y) > PIN.height / 2 + 10)
        element.classList.toggle('is-dot', !free)
        if (free) taken.push(spot)
      }
    }
    map.on('zoom', declutter)
    map.setPadding({ top: 0, right: 0, bottom: coveredNow.current, left: 0 })
    if (found.length > 0) {
      const bounds = new LngLatBounds([me[0], me[1]], [me[0], me[1]])
      for (const { point } of found.slice(0, IN_VIEW)) bounds.extend([point[0], point[1]])
      map.fitBounds(bounds, { // Clear of the bar at the top and the button at the bottom.
        padding: { top: 130, bottom: 95, left: 60, right: 60 }, maxZoom: 17, duration: 0 })
    } else map.jumpTo({ center: [me[0], me[1]], zoom: 16 })
    declutter()
    return () => {
      map.off('zoom', declutter)
      for (const { marker } of pins) marker.remove()
    }
  }, [found, me, want])

  return (
    <div className="places-map" style={{ '--covered': `${covered}px` } as CSSProperties}>
      <div ref={containerRef} className="places-map__canvas" />
      <PhotoButton basemap={basemap} onBasemap={onBasemap} />
    </div>
  )
}
