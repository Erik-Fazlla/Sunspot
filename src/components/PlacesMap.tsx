import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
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
  /** What lies over the top of the map. */
  bar: RefObject<HTMLElement | null>
  untilLabel: (found: PlaceAnswer) => string
  /** "50% sun"; null in the shade or while the forecast is not there. A new function redraws the pins' words. */
  sunLabel: (found: PlaceAnswer) => string | null
  onOpen: (found: PlaceAnswer) => void
}

/** Walking distance: how far around the user shade is drawn. */
const REACH_M = 500
/** The closest places shown when the map opens; the rest are a pinch away. */
const IN_VIEW = 8
/** A pin with a time on it, in pixels, with a little air around it. */
const PIN = { width: 104, height: 60 }
/** The corner over the list that the map's own button takes, with its margins. */
const BUTTON = { width: 158, height: 64 }

/** Where the places on the list are, seen from above with the shade of that moment. */
export function PlacesMap({ me, found, buildings, at, want, basemap, onBasemap, covered, bar, untilLabel, sunLabel, onOpen }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [ready, setReady] = useState(false)
  const satellite = basemap === 'satellite'
  const latest = useRef({ untilLabel, onOpen })
  const coveredNow = useRef(covered)
  /** The user turned or tilted the map. */
  const [turned, setTurned] = useState(false)
  const needleRef = useRef<SVGSVGElement>(null)
  const pinsRef = useRef<{ entry: PlaceAnswer; element: HTMLElement }[]>([])
  useEffect(() => {
    coveredNow.current = covered
    latest.current = { untilLabel, onOpen }
  })

  useEffect(() => {
    const options = { center: me, zoom: 16, interactive: true }
    const map = createFlatMap(containerRef.current!, options, () => setReady(true))
    mapRef.current = map
    const onTurn = () => {
      setTurned(Math.abs(map.getBearing()) > 0.5 || map.getPitch() > 0.5)
      if (needleRef.current) needleRef.current.style.rotate = `${-map.getBearing()}deg`
    }
    map.on('rotate', onTurn)
    map.on('pitch', onTurn)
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
      element.addEventListener('click', (event) => {
        event.stopPropagation()
        latest.current.onOpen(entry)
      })
      const position: [number, number] = [entry.point[0], entry.point[1]]
      return { entry, element, position, marker: new Marker({ element, anchor: 'center' }).setLngLat(position).addTo(map) }
    })
    pinsRef.current = pins
    const barBottom = () => (bar.current?.getBoundingClientRect().bottom ?? 0) - map.getContainer().getBoundingClientRect().top
    const declutter = () => {
      const taken: { x: number; y: number }[] = []
      const self = map.project([me[0], me[1]])
      const { clientWidth: right, clientHeight } = map.getContainer()
      const [top, bottom] = [barBottom(), clientHeight - coveredNow.current]
      for (const { element, position } of pins) {
        const spot = map.project(position)
        const free =
          !taken.some(({ x, y }) => Math.abs(x - spot.x) < PIN.width && Math.abs(y - spot.y) < PIN.height) &&
          // Cut off by the bar, the list, the button or the edge it could not be read.
          spot.x >= PIN.width / 2 &&
          spot.x <= right - PIN.width / 2 &&
          spot.y >= top + PIN.height / 2 &&
          spot.y <= bottom - PIN.height / 2 &&
          !(spot.x + PIN.width / 2 > right - BUTTON.width && spot.y + PIN.height / 2 > bottom - BUTTON.height) &&
          // Never over the user's own dot.
          (Math.abs(self.x - spot.x) > PIN.width / 2 + 10 || Math.abs(self.y - spot.y) > PIN.height / 2 + 10)
        element.classList.toggle('is-dot', !free)
        if (free) taken.push(spot)
      }
    }
    map.on('zoom', declutter)
    map.on('rotate', declutter)
    map.on('pitch', declutter)
    map.on('moveend', declutter)
    map.setPadding({ top: 0, right: 0, bottom: coveredNow.current, left: 0 })
    if (found.length > 0) {
      const bounds = new LngLatBounds([me[0], me[1]], [me[0], me[1]])
      for (const { point } of found.slice(0, IN_VIEW)) bounds.extend([point[0], point[1]])
      map.fitBounds(bounds, { bearing: map.getBearing(), // Clear of the bar at the top and the button at the bottom.
        padding: { top: barBottom() + PIN.height / 2 + 8, bottom: 95, left: 60, right: 60 }, maxZoom: 17, duration: 0 })
    } else map.jumpTo({ center: [me[0], me[1]], zoom: 16 })
    declutter()
    return () => {
      map.off('zoom', declutter)
      map.off('rotate', declutter)
      map.off('pitch', declutter)
      map.off('moveend', declutter)
      for (const { marker } of pins) marker.remove()
    }
  }, [found, me, want, bar])

  // The words on the pins. The forecast often comes later than the places.
  useEffect(() => {
    for (const { entry, element } of pinsRef.current) {
      const sun = sunLabel(entry)
      const until = latest.current.untilLabel(entry)
      const lines = [sun, until].flatMap((text, i) => {
        if (!text) return []
        const line = document.createElement(i === 0 ? 'strong' : 'span')
        line.textContent = text
        return [line]
      })
      element.replaceChildren(...lines)
      element.setAttribute('aria-label', `${entry.place.name}, ${want} ${until}${sun ? `, ${sun}` : ''}`)
    }
  }, [found, me, want, sunLabel])

  return (
    <div className="places-map" style={{ '--covered': `${covered}px` } as CSSProperties}>
      <div ref={containerRef} className="places-map__canvas" />
      <button
        type="button"
        className="north-button"
        hidden={!turned}
        aria-label="Turn the map back: north up, seen from above"
        onClick={() => mapRef.current?.easeTo({ bearing: 0, pitch: 0, duration: 400 })}
      >
        <svg ref={needleRef} viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
          <path d="M12 2 16 12H8Z" fill="#d6452b" />
          <path d="M12 22 8 12h8Z" fill="#9aa1b3" />
        </svg>
      </button>
      <PhotoButton basemap={basemap} onBasemap={onBasemap} />
    </div>
  )
}
