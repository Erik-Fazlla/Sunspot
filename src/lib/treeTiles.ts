// Where tree heights come from: the Canopy Height Map v2 by Meta and the World
// Resources Institute, metres of tree above the ground for the whole world,
// worked out from satellite photos (CC BY 4.0). The big image files (one per
// zoom-10 map tile) are read in place, a few dozen kilobytes at a time, from a
// copy that allows it.
//
// Such a file holds itself in smaller sizes too. The half-size picture is cut
// into squares that are exactly zoom-15 map tiles of 512 x 512 pixels, about
// 1.9 m each in Athens, so one square is one small download.

import { tilesForArea, type TileId } from './offlineArea'

export const TREE_ZOOM = 15
/** Pixels per side of one square. */
export const TREE_PX = 512
const FILE_ZOOM = 10
const PER_FILE = 2 ** (TREE_ZOOM - FILE_ZOOM)
const FILES = 'https://data.source.coop/tge-labs/meta-chm-v2/chm/'
/** The lists of where each square is come first in a file; this holds all of them. */
const HEAD_BYTES = 80_000

/** Bing's name for a tile: one digit per zoom level. */
export function quadkey({ z, x, y }: TileId): string {
  let key = ''
  for (let bit = z - 1; bit >= 0; bit--) key += ((x >> bit) & 1) + 2 * ((y >> bit) & 1)
  return key
}

/** The name one square is stored under. The part after "?" is only for this app. */
export function treeUrl({ x, y }: Pick<TileId, 'x' | 'y'>): string {
  const file = quadkey({ z: FILE_ZOOM, x: Math.floor(x / PER_FILE), y: Math.floor(y / PER_FILE) })
  return `${FILES}${file}.tif?square=${x % PER_FILE},${y % PER_FILE}`
}

export const treeUrlsForArea = (lat: number, lon: number, radiusM: number) =>
  tilesForArea(lat, lon, radiusM, TREE_ZOOM, TREE_ZOOM).map(treeUrl)

export const isTreeUrl = (url: string) => url.startsWith(FILES)

/** Where in the file each square of the half-size picture is: [first byte, length]. */
export function readSquares(head: ArrayBuffer): (column: number, row: number) => [number, number] {
  const view = new DataView(head)
  if (view.getUint32(0, true) !== 0x002a4949) throw new Error('tree file: not a little-endian TIFF')
  for (let at = view.getUint32(4, true); at !== 0; ) {
    const count = view.getUint16(at, true)
    const tags = new Map<number, number>()
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12
      const isShort = view.getUint16(entry + 2, true) === 3
      tags.set(view.getUint16(entry, true), isShort ? view.getUint16(entry + 8, true) : view.getUint32(entry + 8, true))
    }
    // Kind 1 is a smaller copy of the picture; 4 and 5 are masks.
    if (tags.get(254) === 1 && tags.get(256) === TREE_PX * PER_FILE) {
      if (tags.get(322) !== TREE_PX || tags.get(259) !== 8) throw new Error('tree file: unknown layout')
      const [offsets, lengths] = [tags.get(324)!, tags.get(325)!]
      return (column, row) => {
        const at = (row * PER_FILE + column) * 4
        return [view.getUint32(offsets + at, true), view.getUint32(lengths + at, true)]
      }
    }
    at = view.getUint32(at + 2 + count * 12, true)
  }
  throw new Error('tree file: no half-size picture')
}

const heads = new Map<string, Promise<ReturnType<typeof readSquares> | null>>()

async function part(url: string, first: number, length: number, signal?: AbortSignal): Promise<ArrayBuffer | null> {
  const response = await fetch(url, { headers: { Range: `bytes=${first}-${first + length - 1}` }, signal })
  // Open sea has no file.
  if (response.status === 404 || response.status === 403) return null
  // 200 would be the whole file, dozens of megabytes.
  if (response.status !== 206) {
    void response.body?.cancel()
    throw new Error(`tree file: ${response.status}`)
  }
  return response.arrayBuffer()
}

/** One square as a file of its own, still packed; empty where nothing grows. */
export async function fetchTreeSquare(url: string, signal?: AbortSignal): Promise<Response> {
  const [file, square] = url.split('?square=')
  const [column, row] = square.split(',').map(Number)
  let head = heads.get(file)
  if (!head) {
    // Shared by all squares of the file, so one caller giving up must not stop it.
    head = part(file, 0, HEAD_BYTES).then((bytes) => bytes && readSquares(bytes))
    heads.set(file, head)
    head.catch(() => heads.delete(file))
  }
  const find = await head
  const [first, length] = find?.(column, row) ?? [0, 0]
  const packed = length > 0 ? await part(file, first, length, signal) : null
  return new Response(packed ?? new ArrayBuffer(0))
}

/** The heights in metres, row by row from the north-west. */
export async function unpackTrees(packed: ArrayBuffer): Promise<Uint8Array> {
  if (packed.byteLength === 0) return new Uint8Array(TREE_PX * TREE_PX)
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))
  const heights = new Uint8Array(await new Response(stream).arrayBuffer())
  if (heights.length !== TREE_PX * TREE_PX) throw new Error('tree file: wrong size')
  return heights
}
