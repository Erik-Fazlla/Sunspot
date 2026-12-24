// Where the real building heights are kept: small files served with the app,
// one per zoom-13 map tile, made by scripts/heights/build_heights.py from
// EUBUCCO. Only Greece, and only tiles with taller buildings, have one.

import index from '../data/heightTiles.json'
import { tilesForArea, type TileId } from './offlineArea'

export const HEIGHT_ZOOM = 13
const HEIGHT_PATH = 'heights/v1/'

const known = new Map(Object.entries(index as Record<string, number[]>).map(([x, ys]) => [Number(x), new Set(ys)]))

/** Is there a height file for this zoom-13 tile? */
export function hasHeights(x: number, y: number): boolean {
  return known.get(x)?.has(y) ?? false
}

/** Address of a height file. `base` is the full address the app is served from. */
export function heightUrl(x: number, y: number, base: string): string {
  return new URL(`${HEIGHT_PATH}${x}/${y}.bin`, base).href
}

/** The app's own address, which differs between the website and the Android app. */
export function appBase(): string {
  return new URL(import.meta.env.BASE_URL, document.baseURI).href
}

/** The zoom-14 map tile an address points at, or null for any other file. */
export function detailTile(url: string): TileId | null {
  const match = /\/planet\/(?:[^/]+\/)?14\/(\d+)\/(\d+)\.pbf$/.exec(url)
  return match ? { z: 14, x: Number(match[1]), y: Number(match[2]) } : null
}

/** The height files covering the square `radiusM` around a place. */
export function heightUrlsForArea(lat: number, lon: number, radiusM: number, base: string): string[] {
  return tilesForArea(lat, lon, radiusM, HEIGHT_ZOOM, HEIGHT_ZOOM)
    .filter(({ x, y }) => hasHeights(x, y))
    .map(({ x, y }) => heightUrl(x, y, base))
}

