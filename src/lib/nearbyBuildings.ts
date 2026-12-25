// What stands around a spot, read straight from the map's tiles, so an answer
// does not have to wait for a 3D map to be drawn.

import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import type { Position } from 'geojson'
import { PbfReader } from 'pbf'
import { BUILDING_SOURCE_LAYER, MAX_SHADOW_LENGTH_M } from './constants'
import { mapTile } from './mapCache'
import { fillTileUrl, TILE_MAX_ZOOM, tilesForArea, type TileId } from './offlineArea'
import { NEARBY_M, placesFrom, type Around, type NearbyPlace, type PlaceFeature, type Street } from './places'
import { readMapIndex } from './savedPlaces'
import { buildingsFromFeatures, metersToDegrees, type Building } from './shadow'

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

const buildingsIn = (tiles: { id: TileId; tile: VectorTile }[]) =>
  buildingsFromFeatures(
    tiles.flatMap((entry) =>
      [...featuresOf(entry, BUILDING_SOURCE_LAYER)].map((feature) => feature.toGeoJSON(entry.id.x, entry.id.y, entry.id.z)),
    ),
  )

/** Every building that could shade a spot. */
export async function buildingsAround(lat: number, lon: number): Promise<Building[]> {
  return buildingsIn(await tilesAround(lat, lon, REACH_M))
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
  const tiles = await tilesAround(lat, lon, NEARBY_M + REACH_M)
  const features: PlaceFeature[] = []
  const streets: Street[] = []
  for (const entry of tiles) {
    for (const feature of featuresOf(entry, 'poi')) {
      const { class: kind, name } = feature.properties
      if (!name || !KINDS.has(String(kind))) continue
      for (const points of linesOf(feature, entry.id)) features.push({ layer: 'poi', name, class: kind, points })
    }
    for (const feature of featuresOf(entry, 'transportation_name')) {
      const { class: kind, name } = feature.properties
      for (const points of linesOf(feature, entry.id)) features.push({ layer: 'street', name, class: kind, points })
    }
    for (const feature of featuresOf(entry, 'transportation')) {
      const { class: kind, subclass, brunnel } = feature.properties
      if (brunnel === 'tunnel' || !(STREETS.has(String(kind)) || subclass === 'pedestrian')) continue
      for (const line of linesOf(feature, entry.id)) {
        for (let i = 1; i < line.length; i++) streets.push([line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]])
      }
    }
  }
  // The tiles reach well past walking distance; every building kept is looked at for every place.
  const reach = metersToDegrees(NEARBY_M + REACH_M, NEARBY_M + REACH_M, lat)
  const buildings = buildingsIn(tiles).filter(
    ({ bbox }) =>
      bbox[2] >= lon - reach.dLon &&
      bbox[0] <= lon + reach.dLon &&
      bbox[3] >= lat - reach.dLat &&
      bbox[1] <= lat + reach.dLat,
  )
  return { places: placesFrom(features), buildings, streets }
}
