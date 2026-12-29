// The flat map seen from above, shared by the list of places and the page of
// one place: set-up, the shade of one moment, and the optional satellite photo.
// Only call the drawing functions once the map has loaded.

import { AttributionControl, Map as MapLibreMap, type CanvasSource } from 'maplibre-gl'
import type { Position } from 'geojson'
import { applyCleanBasemap } from './basemap'
import { BUILDING_3D_LAYER, MAP_STYLE_URL, MAX_SHADOW_LENGTH_M } from './constants'
import { ESRI_ATTRIBUTION, esriImageryTileUrl, IMAGERY_DEFAULT_OPACITY, IMAGERY_MAX_ZOOM, imageryTone } from './imagery'
import { pixelRatio, throughStore } from './mapEngine'
import { SHADE_OPACITY } from './overlay'
import { metersToDegrees, shadowOffset, shadowRibbons, type Building } from './shadow'
import { extentCorners, extentProjector, paintShadows, SHADE_FILL, SHADOW_CANVAS_PX, shadowExtent } from './shadowCanvas'
import { getSunPosition } from './sun'
import { paintTrees, paintTreeShade } from './treeCanvas'

const SHADE = 'sunspot-shade'
const PHOTO = 'sunspot-photo'
const TREES = 'sunspot-trees'
const TREE_GREEN = '#8fbf86'
const BUILDING_OPACITY_ON_MAP = 0.94
/** Over a photo the drawn buildings turn into faint glass boxes, so the real roofs show through. */
const BUILDING_OPACITY_ON_PHOTO = 0.28

interface FlatMapOptions {
  center: Position
  zoom: number
  /** False for a picture of a map: no gestures, and the page scrolls when it is swiped. */
  interactive: boolean
}

const styleLabels = (map: MapLibreMap, onPhoto: boolean) =>
  applyCleanBasemap(map as unknown as Parameters<typeof applyCleanBasemap>[0], onPhoto)

/** Make a map that stays flat and north-up. `onLoad` runs once it can be drawn on. */
export function createFlatMap(
  container: HTMLElement,
  { center, zoom, interactive }: FlatMapOptions,
  onLoad: () => void,
): MapLibreMap {
  const map = new MapLibreMap({
    container,
    style: MAP_STYLE_URL,
    center: [center[0], center[1]],
    zoom,
    interactive,
    pitchWithRotate: false,
    dragRotate: false,
    touchPitch: false,
    pixelRatio: pixelRatio(),
    transformRequest: throughStore,
    attributionControl: false,
  })
  map.touchZoomRotate.disableRotation()
  map.addControl(new AttributionControl({ compact: true }), 'bottom-left')
  map.on('error', (e) => console.error('[flat map]', e.error?.message ?? e))
  map.on('load', () => {
    styleLabels(map, false)
    if (map.getLayer(BUILDING_3D_LAYER)) {
      map.setPaintProperty(BUILDING_3D_LAYER, 'fill-extrusion-color', '#efeae0')
      map.setPaintProperty(BUILDING_3D_LAYER, 'fill-extrusion-opacity', BUILDING_OPACITY_ON_MAP)
    }
    // The credits start folded behind their "i" button.
    const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib')
    credits?.classList.remove('maplibregl-compact-show')
    credits?.removeAttribute('open')
    onLoad()
  })
  return map
}

/** A still map lent to one picture at a time. */
interface StillMap {
  map: MapLibreMap
  /** What the map draws in; it moves from picture to picture. */
  host: HTMLElement
  loaded: boolean
  onLoad: (() => void) | null
}

/** Starting a map takes a phone about a second, so the last one is kept for the next picture. */
let spare: StillMap | null = null

/** Show a still map in `container`. `onLoad` runs once it can be drawn on. */
export function borrowStillMap(container: HTMLElement, center: Position, zoom: number, onLoad: () => void): StillMap {
  const kept = spare
  spare = null
  if (kept) {
    container.append(kept.host)
    kept.map.resize()
    kept.map.jumpTo({ center: [center[0], center[1]], zoom })
    if (kept.loaded) onLoad()
    else kept.onLoad = onLoad
    return kept
  }
  const host = document.createElement('div')
  host.className = 'still-map'
  container.append(host)
  const map = createFlatMap(host, { center, zoom, interactive: false }, () => {
    still.loaded = true
    still.onLoad?.()
  })
  const still: StillMap = { map, host, loaded: false, onLoad }
  return still
}

/** Hand it back with everything drawn on it already removed. */
export function returnStillMap(still: StillMap): void {
  still.onLoad = null
  still.host.remove()
  // Browsers allow only a few live maps at once.
  if (spare) still.map.remove()
  else spare = still
}

interface Shade {
  /** The moment whose shade is drawn. */
  at: Date
  centre: Position
  buildings: Building[]
  satellite: boolean
  /** How far from the centre shade is drawn, in metres. */
  reachM: number
}

/**
 * Paint the shade of one moment around a point; nothing when the sun is down.
 * Returns its own clean-up, which must not be called after `map.remove()`.
 */
export function drawShade(map: MapLibreMap, { at, centre, buildings, satellite, reachM }: Shade): () => void {
  const nothing = () => {}
  const [lon, lat] = centre
  const sun = getSunPosition(at, lat, lon)
  if (sun.altitudeRad <= 0) return nothing
  const margin = metersToDegrees(MAX_SHADOW_LENGTH_M, MAX_SHADOW_LENGTH_M, lat)
  const reach = metersToDegrees(reachM, reachM, lat)
  const view: [number, number, number, number] = [
    lon - reach.dLon,
    lat - reach.dLat,
    lon + reach.dLon,
    lat + reach.dLat,
  ]
  const visible = buildings.filter(
    ({ bbox }) =>
      bbox[2] >= view[0] - margin.dLon &&
      bbox[0] <= view[2] + margin.dLon &&
      bbox[3] >= view[1] - margin.dLat &&
      bbox[1] <= view[3] + margin.dLat,
  )
  const extent = shadowExtent(view, visible.map(({ bbox }) => bbox), margin)
  if (!extent) return nothing
  const canvas = document.createElement('canvas')
  canvas.width = SHADOW_CANVAS_PX
  canvas.height = SHADOW_CANVAS_PX
  const painter = canvas.getContext('2d')
  if (!painter) return nothing
  const solid = visible.filter(({ canopy }) => !canopy)
  const canopies = visible.flatMap(({ canopy }) => canopy ?? [])
  const project = extentProjector(extent, canvas.width, canvas.height)
  const perMetre = shadowOffset(1, sun, lat)
  const rings = solid.flatMap((building) => {
    const offset = shadowOffset(building.height, sun, lat)
    return offset ? shadowRibbons(building.ring, offset) : []
  })
  painter.fillStyle = SHADE_FILL
  paintShadows(painter, canvas.width, canvas.height, extent, rings, solid.map(({ ring }) => ring), () => {
    if (perMetre) paintTreeShade(painter, canopies, extent, project, perMetre, MAX_SHADOW_LENGTH_M * Math.tan(sun.altitudeRad), SHADE_FILL)
  })
  const corners = extentCorners(extent) as unknown as Parameters<CanvasSource['setCoordinates']>[0]
  const opacity = satellite ? SHADE_OPACITY.satellite : SHADE_OPACITY.map
  map.addSource(SHADE, { type: 'canvas', canvas, animate: false, coordinates: corners })
  map.addLayer(
    { id: SHADE, type: 'raster', source: SHADE, paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0 } },
    map.getLayer(BUILDING_3D_LAYER) ? BUILDING_3D_LAYER : undefined,
  )
  // On a photo the trees can be seen; on the drawn map they explain the shade.
  const crowns = satellite || canopies.length === 0 ? null : document.createElement('canvas')
  const crownPainter = crowns?.getContext('2d')
  if (crowns && crownPainter) {
    crowns.width = canvas.width
    crowns.height = canvas.height
    paintTrees(crownPainter, canopies, extent, project, TREE_GREEN)
    map.addSource(TREES, { type: 'canvas', canvas: crowns, animate: false, coordinates: corners })
    map.addLayer({ id: TREES, type: 'raster', source: TREES, paint: { 'raster-opacity': 0.75, 'raster-fade-duration': 0 } }, SHADE)
  }
  return () => {
    map.removeLayer(SHADE)
    map.removeSource(SHADE)
    if (!map.getSource(TREES)) return
    map.removeLayer(TREES)
    map.removeSource(TREES)
  }
}

/**
 * Lay the satellite photo over the drawn map, or take it off again. The drawn
 * map stays underneath, so there is still something to see without internet.
 */
export function showPhoto(map: MapLibreMap, on: boolean): void {
  if (!map.getSource(PHOTO)) {
    // Added on first use only, so its tiles are never requested for nothing.
    if (!on) return
    // Muted, so the photo's own, frozen shadows recede behind the computed shade.
    const tone = imageryTone(IMAGERY_DEFAULT_OPACITY)
    map.addSource(PHOTO, {
      type: 'raster',
      tiles: [esriImageryTileUrl(import.meta.env.VITE_ESRI_KEY as string | undefined)],
      tileSize: 256,
      maxzoom: IMAGERY_MAX_ZOOM,
      attribution: ESRI_ATTRIBUTION,
    })
    // Above the drawn land and roads, below the shade, buildings and labels.
    map.addLayer(
      {
        id: PHOTO,
        type: 'raster',
        source: PHOTO,
        paint: {
          'raster-opacity': IMAGERY_DEFAULT_OPACITY,
          'raster-saturation': tone.saturation,
          'raster-contrast': tone.contrast,
          'raster-brightness-min': tone.brightnessMin,
        },
      },
      [TREES, SHADE, BUILDING_3D_LAYER].find((id) => map.getLayer(id)),
    )
  }
  map.setLayoutProperty(PHOTO, 'visibility', on ? 'visible' : 'none')
  if (map.getLayer(BUILDING_3D_LAYER)) {
    const opacity = on ? BUILDING_OPACITY_ON_PHOTO : BUILDING_OPACITY_ON_MAP
    map.setPaintProperty(BUILDING_3D_LAYER, 'fill-extrusion-opacity', opacity)
  }
  // Pale-on-light for the drawn map, white-on-dark over a photo.
  styleLabels(map, on)
}
