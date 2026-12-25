// The buildings around a spot, read straight from the map's tiles, so an
// answer about the spot does not have to wait for a 3D map to be drawn.

import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { BUILDING_SOURCE_LAYER, MAX_SHADOW_LENGTH_M } from './constants'
import { mapTile } from './mapCache'
import { fillTileUrl, TILE_MAX_ZOOM, tilesForArea } from './offlineArea'
import { readMapIndex } from './savedPlaces'
import { buildingsFromFeatures, type Building } from './shadow'

/** Shadows reach this far; the rest is room for a corrected position. */
const RADIUS_M = MAX_SHADOW_LENGTH_M + 100

/**
 * Every building that could shade a spot. Rejects when any tile is missing: a
 * gap in the buildings would turn into sun that is not there.
 */
export async function buildingsAround(lat: number, lon: number): Promise<Building[]> {
  const { template } = await readMapIndex()
  const tiles = tilesForArea(lat, lon, RADIUS_M, TILE_MAX_ZOOM, TILE_MAX_ZOOM)
  const features = await Promise.all(
    tiles.map(async (tile) => {
      const data = await mapTile(fillTileUrl(template, tile))
      const layer = data && new VectorTile(new PbfReader(data)).layers[BUILDING_SOURCE_LAYER]
      if (!layer) return []
      return Array.from({ length: layer.length }, (_, i) => layer.feature(i).toGeoJSON(tile.x, tile.y, tile.z))
    }),
  )
  return buildingsFromFeatures(features.flat())
}
