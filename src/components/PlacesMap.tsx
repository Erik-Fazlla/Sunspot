import { useEffect, useRef, useState } from 'react'
import { AttributionControl, LngLatBounds, Map as MapLibreMap, Marker, type CanvasSource } from 'maplibre-gl'
import type { Position } from 'geojson'
import { applyCleanBasemap } from '../lib/basemap'
import { BUILDING_3D_LAYER, MAP_STYLE_URL, MAX_SHADOW_LENGTH_M } from '../lib/constants'
import { pixelRatio, throughStore } from '../lib/mapEngine'
import { SHADE_OPACITY } from '../lib/overlay'
import type { PlaceAnswer } from '../lib/places'
import { metersToDegrees, shadowOffset, shadowRibbons, type Building } from '../lib/shadow'
import { extentCorners, paintShadows, SHADE_FILL, SHADOW_CANVAS_PX, shadowExtent } from '../lib/shadowCanvas'
import { getSunPosition } from '../lib/sun'

interface Props {
  me: Position
  found: PlaceAnswer[]
  buildings: Building[]
  /** The moment whose shade is drawn. */
  at: Date
  want: 'sun' | 'shade'
  untilLabel: (found: PlaceAnswer) => string
  onOpen: (found: PlaceAnswer) => void
}

const SHADE = 'sunspot-shade'
/** The closest places shown when the map opens; the rest are a pinch away. */
const IN_VIEW = 8
/** A pin with a time on it, in pixels, with a little air around it. */
const PIN = { width: 104, height: 50 }

/** Where the places on the list are, seen from above with the shade of that moment. */
export function PlacesMap({ me, found, buildings, at, want, untilLabel, onOpen }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [ready, setReady] = useState(false)
  const latest = useRef({ untilLabel, onOpen })
  useEffect(() => {
    latest.current = { untilLabel, onOpen }
  })

  useEffect(() => {
    const map = new MapLibreMap({
      container: containerRef.current!,
      style: MAP_STYLE_URL,
      center: [me[0], me[1]],
      zoom: 16,
      pitchWithRotate: false,
      dragRotate: false,
      touchPitch: false,
      pixelRatio: pixelRatio(),
      transformRequest: throughStore,
      attributionControl: false,
    })
    map.touchZoomRotate.disableRotation()
    map.addControl(new AttributionControl({ compact: true }), 'bottom-left')
    map.on('error', (e) => console.error('[places map]', e.error?.message ?? e))
    map.on('load', () => {
      applyCleanBasemap(map as unknown as Parameters<typeof applyCleanBasemap>[0])
      if (map.getLayer(BUILDING_3D_LAYER)) {
        map.setPaintProperty(BUILDING_3D_LAYER, 'fill-extrusion-color', '#efeae0')
        map.setPaintProperty(BUILDING_3D_LAYER, 'fill-extrusion-opacity', 0.94)
      }
      // The credits start folded behind their "i" button.
      const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib')
      credits?.classList.remove('maplibregl-compact-show')
      credits?.removeAttribute('open')
      setReady(true)
    })
    mapRef.current = map
    return () => {
      mapRef.current = null
      setReady(false)
      map.remove()
    }
    // The map is made once; moves are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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

  // The shade, painted once per moment for everything in walking distance.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const sun = getSunPosition(at, me[1], me[0])
    const margin = metersToDegrees(MAX_SHADOW_LENGTH_M, MAX_SHADOW_LENGTH_M, me[1])
    const reach = metersToDegrees(500, 500, me[1])
    const view: [number, number, number, number] = [me[0] - reach.dLon, me[1] - reach.dLat, me[0] + reach.dLon, me[1] + reach.dLat]
    const visible = buildings.filter(
      ({ bbox }) =>
        bbox[2] >= view[0] - margin.dLon &&
        bbox[0] <= view[2] + margin.dLon &&
        bbox[3] >= view[1] - margin.dLat &&
        bbox[1] <= view[3] + margin.dLat,
    )
    const extent = shadowExtent(view, visible.map(({ bbox }) => bbox), margin)
    if (!extent || sun.altitudeRad <= 0) return
    const canvas = document.createElement('canvas')
    canvas.width = SHADOW_CANVAS_PX
    canvas.height = SHADOW_CANVAS_PX
    const painter = canvas.getContext('2d')
    if (!painter) return
    const rings = visible.flatMap((building) => {
      const offset = shadowOffset(building.height, sun, me[1])
      return offset ? shadowRibbons(building.ring, offset) : []
    })
    painter.fillStyle = SHADE_FILL
    paintShadows(painter, canvas.width, canvas.height, extent, rings, visible.map(({ ring }) => ring))
    const corners = extentCorners(extent) as unknown as Parameters<CanvasSource['setCoordinates']>[0]
    map.addSource(SHADE, { type: 'canvas', canvas, animate: false, coordinates: corners })
    map.addLayer(
      { id: SHADE, type: 'raster', source: SHADE, paint: { 'raster-opacity': SHADE_OPACITY.map, 'raster-fade-duration': 0 } },
      map.getLayer(BUILDING_3D_LAYER) ? BUILDING_3D_LAYER : undefined,
    )
    return () => {
      // Already gone when the whole map was removed first.
      if (mapRef.current !== map) return
      map.removeLayer(SHADE)
      map.removeSource(SHADE)
    }
  }, [ready, at, me, buildings])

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
    if (found.length > 0) {
      const bounds = new LngLatBounds([me[0], me[1]], [me[0], me[1]])
      for (const { point } of found.slice(0, IN_VIEW)) bounds.extend([point[0], point[1]])
      map.fitBounds(bounds, { padding: { top: 130, bottom: 60, left: 60, right: 60 }, maxZoom: 17, duration: 0 })
    } else map.jumpTo({ center: [me[0], me[1]], zoom: 16 })
    declutter()
    return () => {
      map.off('zoom', declutter)
      for (const { marker } of pins) marker.remove()
    }
  }, [found, me, want])

  return <div ref={containerRef} className="places-map" />
}
