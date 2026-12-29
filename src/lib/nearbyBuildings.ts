// What stands around a spot, read straight from the map's tiles, so an answer
// does not have to wait for a 3D map to be drawn.

import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import type { Position } from 'geojson'
import { PbfReader } from 'pbf'
import { BUILDING_SOURCE_LAYER, MAX_SHADOW_LENGTH_M } from './constants'
import { mapTile, storedFetch } from './mapCache'
import { fillTileUrl, TILE_MAX_ZOOM, tilesForArea, type TileId } from './offlineArea'
import { NEARBY_M, placesFrom, type Around, type NearbyPlace, type PlaceFeature, type Street } from './places'
import { readMapIndex } from './savedPlaces'
import { buildingsFromFeatures, metersToDegrees, treesAsCaster, type Building } from './shadow'
import { makeCanopy } from './trees'
import { TREE_PX, TREE_ZOOM, treeUrl, unpackTrees } from './treeTiles'
import { pacer } from './wait'

/** Shadows reach this far; the rest is room for a corrected position. */
const REACH_M = MAX_SHADOW_LENGTH_M + 100

/**
 * The detailed map tiles around a spot. Rejects when any is missing: a gap in
 * the buildings would turn into sun that is not there.
 */
async function tilesAround(lat: number, lon: number, radiusM: number): Promise<{ id: TileId; tile: VectorTile }[]> {
  const { template } = await readMapIndex()
  const tiles = await Promise.all(
    tilesForArea(lat, lon, radiusM, TILE_MAX_ZOOM, TILE_MAX_ZOOM).map(async (id) => {
      const data = await mapTile(fillTileUrl(template, id))
      return data ? [{ id, tile: new VectorTile(new PbfReader(data)) }] : []
    }),
  )
  return tiles.flat()
}

function* featuresOf({ tile }: { tile: VectorTile }, name: string): Generator<VectorTileFeature> {
  const layer = tile.layers[name]
  for (let i = 0; i < (layer?.length ?? 0); i++) yield layer.feature(i)
}

/** A box around a spot in the coordinates of one tile: [left, top, right, bottom]. */
export function boxInTile({ x, y, z }: TileId, extent: number, lat: number, lon: number, radiusM: number) {
  const { dLon, dLat } = metersToDegrees(radiusM, radiusM, lat)
  const across = (degrees: number) => (((degrees + 180) / 360) * 2 ** z - x) * extent
  const down = (degrees: number) => {
    const sin = Math.sin((degrees * Math.PI) / 180)
    return ((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** z - y) * extent
  }
  return [across(lon - dLon), down(lat + dLat), across(lon + dLon), down(lat - dLat)] as const
}

/**
 * The buildings that reach within `radiusM` of a spot. A city tile holds
 * thousands of others, which are skipped before the costly part.
 */
async function buildingsIn(tiles: { id: TileId; tile: VectorTile }[], lat: number, lon: number, radiusM: number) {
  const pause = pacer()
  const near: ReturnType<VectorTileFeature['toGeoJSON']>[] = []
  for (const entry of tiles) {
    const { id } = entry
    let box: ReturnType<typeof boxInTile> | null = null
    for (const feature of featuresOf(entry, BUILDING_SOURCE_LAYER)) {
      box ??= boxInTile(id, feature.extent, lat, lon, radiusM)
      const [left, top, right, bottom] = feature.bbox()
      if (right >= box[0] && bottom >= box[1] && left <= box[2] && top <= box[3]) {
        near.push(feature.toGeoJSON(id.x, id.y, id.z))
      }
      await pause()
    }
  }
  return buildingsFromFeatures(near)
}

/** Trees throw much shorter shadows than tower blocks. */
const TREE_REACH_M = 150
/** Buildings are the bigger part of the answer: they do not wait longer than this for the trees. */
const TREE_LIMIT_MS = 8000

/** The trees around a spot; none when they cannot be had, since an answer without them is still of use. */
async function treesIn(lat: number, lon: number, radiusM: number): Promise<Building[]> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), TREE_LIMIT_MS)
  const late = new Promise<never>((_, reject) => stop.signal.addEventListener('abort', () => reject(new Error('too slow'))))
  try {
    const all = tilesForArea(lat, lon, radiusM, TREE_ZOOM, TREE_ZOOM).map(async (tile) => {
      const response = await storedFetch(treeUrl(tile), stop.signal)
      const heights = await unpackTrees(await response.arrayBuffer())
      return treesAsCaster(makeCanopy(tile, TREE_PX, heights))
    })
    return await Promise.race([Promise.all(all), late])
  } catch (error) {
    console.warn('[trees] only buildings are counted:', error)
    return []
  } finally {
    clearTimeout(timer)
  }
}

/** The shade is also drawn on a small map, which shows a little more than the spot itself. */
const DRAWN_M = 250
/** Places read lately; several screens ask about the same ones. */
const READ_LIMIT = 12
const lately = new Map<string, Promise<Building[]>>()

/** Every building and tree that could shade a spot, or the small map around it. */
export function buildingsAround(lat: number, lon: number): Promise<Building[]> {
  const key = `${lat.toFixed(6)},${lon.toFixed(6)}`
  const known = lately.get(key)
  if (known) return known
  const trees = treesIn(lat, lon, TREE_REACH_M + DRAWN_M)
  const work = tilesAround(lat, lon, REACH_M)
    .then((tiles) => buildingsIn(tiles, lat, lon, REACH_M + DRAWN_M))
    .then(async (buildings) => [...buildings, ...(await trees)])
  lately.set(key, work)
  // Without trees it is not remembered either: they may come next time.
  void trees.then((found) => found.length === 0 && lately.delete(key))
  // Not remembered when it failed: the connection may come back.
  work.catch(() => lately.delete(key))
  if (lately.size > READ_LIMIT) lately.delete(lately.keys().next().value!)
  return work
}

/** Streets a café can face. Footpaths are left out: many run through buildings. */
const STREETS = new Set(['primary', 'secondary', 'tertiary', 'minor', 'service', 'busway'])
/** The only kinds of place read; a city tile holds thousands of others. */
const KINDS = new Set(['cafe', 'park', 'garden', 'attraction'])

/** The lines of a feature as [lon, lat] points; a point is a line of one. */
function linesOf(feature: VectorTileFeature, { x, y, z }: TileId): Position[][] {
  const { geometry } = feature.toGeoJSON(x, y, z)
  switch (geometry.type) {
    case 'Point':
      return [[geometry.coordinates]]
    case 'MultiPoint':
      return geometry.coordinates.map((point) => [point])
    case 'LineString':
      return [geometry.coordinates]
    case 'MultiLineString':
      return geometry.coordinates
    default:
      return []
  }
}

export interface Surroundings extends Around {
  places: NearbyPlace[]
}

/** Everything the Nearby list needs: the places in walking distance, and what shades them. */
export async function surroundings(lat: number, lon: number): Promise<Surroundings> {
  const trees = treesIn(lat, lon, NEARBY_M + TREE_REACH_M)
  const tiles = await tilesAround(lat, lon, NEARBY_M + REACH_M)
  const features: PlaceFeature[] = []
  const streets: Street[] = []
  const pause = pacer()
  for (const entry of tiles) {
    for (const feature of featuresOf(entry, 'poi')) {
      const { class: kind, name } = feature.properties
      if (!name || !KINDS.has(String(kind))) continue
      for (const points of linesOf(feature, entry.id)) features.push({ layer: 'poi', name, class: kind, points })
      await pause()
    }
    for (const feature of featuresOf(entry, 'transportation_name')) {
      const { class: kind, name } = feature.properties
      for (const points of linesOf(feature, entry.id)) features.push({ layer: 'street', name, class: kind, points })
      await pause()
    }
    for (const feature of featuresOf(entry, 'transportation')) {
      const { class: kind, subclass, brunnel } = feature.properties
      if (brunnel === 'tunnel' || !(STREETS.has(String(kind)) || subclass === 'pedestrian')) continue
      for (const line of linesOf(feature, entry.id)) {
        for (let i = 1; i < line.length; i++) streets.push([line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]])
      }
      await pause()
    }
  }
  // The tiles reach well past walking distance; every building kept is looked at for every place.
  const buildings = await buildingsIn(tiles, lat, lon, NEARBY_M + REACH_M)
  return { places: placesFrom(features), buildings: [...buildings, ...(await trees)], streets }
}
