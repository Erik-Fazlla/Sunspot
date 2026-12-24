// Puts real building heights into a map tile.
//
// The map's tiles give every building without a height in OpenStreetMap a
// height of 5 m. In Greek cities that is nearly all of them (97% in central
// Athens), so a six-floor block threw the shadow of a shed. This rewrites the
// tile's building layer before the map sees it, so the 3D buildings, the shade
// and the spot check all use the same corrected height. Runs in a worker
// (heightWorker.ts); see heightTiles.ts for the files.

import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader, PbfWriter } from 'pbf'

/** The height the map's tiles use when they do not know it. */
export const TILE_DEFAULT_HEIGHT_M = 5
/** Unmatched footprints smaller than this are sheds and kiosks: left alone. */
const MIN_GUESS_AREA_M2 = 40
/** How far to look for neighbours when a building is not in the height file. */
const NEIGHBOUR_RADIUS_M = 60
const MIN_NEIGHBOURS = 3
const BUILDING_LAYER = 'building'
const LAYERS_FIELD = 3
const POLYGON = 3
/** Cells per side of the lookup grid. */
const GRID = 64

type Vertex = { x: number; y: number }
type Value = string | number | boolean

/** Buildings of a height file that fall in one map tile, in that tile's own units. */
export interface HeightPoints {
  x: Float64Array
  y: Float64Array
  height: Float64Array
  /** Point numbers per grid cell, in file order (largest building first). */
  cells: Map<number, number[]>
  cellSize: number
}

const cellKey = (column: number, row: number) => row * 4096 + column

/**
 * Reads a zoom-13 height file (4 bytes per building: 12 bits x, 12 bits y,
 * 8 bits height in half metres) for one of its four zoom-14 tiles.
 */
export function readHeightPoints(file: ArrayBuffer, tileX: number, tileY: number, extent: number): HeightPoints {
  const view = new DataView(file)
  const count = Math.floor(file.byteLength / 4)
  const x: number[] = []
  const y: number[] = []
  const height: number[] = []
  const cells = new Map<number, number[]>()
  const cellSize = extent / GRID
  const scale = (2 * extent) / 4096
  // Buildings over the edge still help their neighbours on this side.
  const margin = extent / 16
  for (let i = 0; i < count; i++) {
    const packed = view.getUint32(i * 4)
    const px = ((packed >>> 20) + 0.5) * scale - (tileX % 2) * extent
    const py = (((packed >>> 8) & 0xfff) + 0.5) * scale - (tileY % 2) * extent
    if (px < -margin || py < -margin || px > extent + margin || py > extent + margin) continue
    const key = cellKey(Math.floor(px / cellSize) + 8, Math.floor(py / cellSize) + 8)
    const cell = cells.get(key)
    if (cell) cell.push(x.length)
    else cells.set(key, [x.length])
    x.push(px)
    y.push(py)
    height.push((packed & 0xff) / 2)
  }
  return { x: Float64Array.from(x), y: Float64Array.from(y), height: Float64Array.from(height), cells, cellSize }
}

function pointsInBox(points: HeightPoints, west: number, north: number, east: number, south: number): number[] {
  const { cells, cellSize, x, y } = points
  const found: number[] = []
  for (let row = Math.floor(north / cellSize); row <= Math.floor(south / cellSize); row++) {
    for (let column = Math.floor(west / cellSize); column <= Math.floor(east / cellSize); column++) {
      for (const i of cells.get(cellKey(column + 8, row + 8)) ?? []) {
        if (x[i] >= west && x[i] <= east && y[i] >= north && y[i] <= south) found.push(i)
      }
    }
  }
  return found
}

function inRing(px: number, py: number, ring: Vertex[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Positive for an outer ring in a vector tile (y grows downward), negative for a hole. */
function ringArea(ring: Vertex[]): number {
  let sum = 0
  for (let i = 0; i < ring.length - 1; i++) sum += ring[i].x * ring[i + 1].y - ring[i + 1].x * ring[i].y
  return sum / 2
}

/**
 * Height for one footprint: the building of the height file standing inside
 * it, else the middle height of the buildings around it, else null.
 */
export function heightForRing(ring: Vertex[], points: HeightPoints, metersPerUnit: number): number | null {
  let west = Infinity
  let north = Infinity
  let east = -Infinity
  let south = -Infinity
  for (const { x, y } of ring) {
    west = Math.min(west, x)
    east = Math.max(east, x)
    north = Math.min(north, y)
    south = Math.max(south, y)
  }
  // In file order, so the largest building wins when a footprint holds several.
  const inside = pointsInBox(points, west, north, east, south)
    .sort((a, b) => a - b)
    .find((i) => inRing(points.x[i], points.y[i], ring))
  if (inside !== undefined) return points.height[inside]

  if (Math.abs(ringArea(ring)) * metersPerUnit ** 2 < MIN_GUESS_AREA_M2) return null
  const reach = NEIGHBOUR_RADIUS_M / metersPerUnit
  const near = pointsInBox(points, west - reach, north - reach, east + reach, south + reach)
    .map((i) => points.height[i])
    .sort((a, b) => a - b)
  return near.length >= MIN_NEIGHBOURS ? near[Math.floor(near.length / 2)] : null
}

/** One polygon as vector-tile drawing commands. */
function encodePolygon(rings: Vertex[][]): number[] {
  const out: number[] = []
  const zigzag = (n: number) => (n << 1) ^ (n >> 31)
  let x = 0
  let y = 0
  const move = (to: Vertex) => {
    out.push(zigzag(to.x - x), zigzag(to.y - y))
    x = to.x
    y = to.y
  }
  for (const ring of rings) {
    // The last vertex repeats the first; the "close" command stands for it.
    const open = ring.slice(0, -1)
    out.push((1 << 3) | 1)
    move(open[0])
    out.push(((open.length - 1) << 3) | 2)
    for (const vertex of open.slice(1)) move(vertex)
    out.push((1 << 3) | 7)
  }
  return out
}

interface OutFeature {
  id?: number
  tags: number[]
  geometry: number[]
}

/** The building layer with real heights, as a vector-tile layer message. */
function rewriteBuildings(tile: Uint8Array, points: (extent: number) => HeightPoints, metersPerTile: number): Uint8Array {
  const layer = new VectorTile(new PbfReader(tile)).layers[BUILDING_LAYER]
  const metersPerUnit = metersPerTile / layer.extent
  const heights = points(layer.extent)
  const keys = new Map<string, number>()
  const values = new Map<Value, number>()
  const slot = <T>(table: Map<T, number>, entry: T) => {
    let at = table.get(entry)
    if (at === undefined) table.set(entry, (at = table.size))
    return at
  }
  const tagsOf = (properties: Record<string, Value>) =>
    Object.entries(properties).flatMap(([key, value]) => [slot(keys, key), slot(values, value)])

  const features: OutFeature[] = []
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i)
    if (feature.type !== POLYGON) continue
    const properties = feature.properties as Record<string, Value>
    const polygons: Vertex[][][] = []
    for (const ring of feature.loadGeometry()) {
      if (ring.length < 4) continue
      const area = ringArea(ring)
      if (area > 0) polygons.push([ring])
      else if (area < 0) polygons.at(-1)?.push(ring)
    }
    const unknown = properties.render_height === TILE_DEFAULT_HEIGHT_M && !properties.render_min_height
    for (const rings of polygons) {
      const height = unknown ? heightForRing(rings[0], heights, metersPerUnit) : null
      features.push({
        // Tiles merge look-alike buildings into one feature. Once apart they
        // are different buildings and must not share its id.
        ...(polygons.length === 1 && feature.id !== undefined ? { id: feature.id } : {}),
        tags: tagsOf(height === null ? properties : { ...properties, render_height: height }),
        geometry: encodePolygon(rings),
      })
    }
  }

  const pbf = new PbfWriter()
  pbf.writeStringField(1, BUILDING_LAYER)
  for (const feature of features) {
    pbf.writeMessage(2, (one: OutFeature, writer: PbfWriter) => {
      if (one.id !== undefined) writer.writeVarintField(1, one.id)
      writer.writePackedVarint(2, one.tags)
      writer.writeVarintField(3, POLYGON)
      writer.writePackedVarint(4, one.geometry)
    }, feature)
  }
  for (const key of keys.keys()) pbf.writeStringField(3, key)
  for (const value of values.keys()) {
    pbf.writeMessage(4, (one: Value, writer: PbfWriter) => {
      if (typeof one === 'string') writer.writeStringField(1, one)
      else if (typeof one === 'boolean') writer.writeBooleanField(7, one)
      else writer.writeDoubleField(3, one)
    }, value)
  }
  pbf.writeVarintField(5, layer.extent)
  pbf.writeVarintField(15, 2)
  return pbf.finish()
}

/** Ground width of a zoom-14 tile in metres at its middle. */
function tileWidthM(tileY: number): number {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (tileY + 0.5)) / 2 ** 14)))
  return (40_075_016.686 * Math.cos(lat)) / 2 ** 14
}

/**
 * The zoom-14 tile with real heights in its building layer. Every other layer
 * is copied byte for byte. A tile without buildings comes back unchanged.
 */
export function applyHeights(tile: ArrayBuffer, heightFile: ArrayBuffer, tileX: number, tileY: number): ArrayBuffer {
  const bytes = new Uint8Array(tile)
  const reader = new PbfReader(bytes)
  const pbf = new PbfWriter()
  let found = false
  while (reader.pos < reader.length) {
    const tag = reader.readVarint()
    if (tag >> 3 !== LAYERS_FIELD) {
      reader.skip(tag)
      continue
    }
    const layer = reader.readBytes()
    const name = new PbfReader(layer).readFields(
      (field, result, inner) => {
        if (field === 1) result.name = inner.readString()
      },
      { name: '' },
    ).name
    if (name === BUILDING_LAYER) {
      found = true
      const wrapped = new PbfWriter()
      wrapped.writeBytesField(LAYERS_FIELD, layer)
      const points = (extent: number) => readHeightPoints(heightFile, tileX, tileY, extent)
      pbf.writeBytesField(LAYERS_FIELD, rewriteBuildings(wrapped.finish(), points, tileWidthM(tileY)))
    } else pbf.writeBytesField(LAYERS_FIELD, layer)
  }
  if (!found) return tile
  const done = pbf.finish()
  return done.buffer.slice(done.byteOffset, done.byteOffset + done.byteLength) as ArrayBuffer
}
