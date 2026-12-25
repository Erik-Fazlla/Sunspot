// Set-up shared by every map in the app. Import it before creating one.

import { addProtocol, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { loadFromStore, STORE_PROTOCOL, toStoreUrl } from './mapCache'

// Vite pre-bundles maplibre-gl, so its "worker next to the module" lookup
// would miss. Point it at a worker bundle Vite builds for us.
setWorkerUrl(workerUrl)

// Map files are looked up on the device before the network (lib/mapCache.ts):
// that is what makes the map quick to open and saved places work offline.
addProtocol(STORE_PROTOCOL, loadFromStore)

/**
 * Phones report three or more device pixels per CSS pixel. Drawing a 3D map
 * at that density costs far more than it shows; two is sharp enough.
 */
const MAX_PIXEL_RATIO = 2
export const pixelRatio = () => Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)

/** Send tile-server requests through the on-device store. */
export function throughStore(url: string): { url: string } | undefined {
  const stored = toStoreUrl(url)
  return stored ? { url: stored } : undefined
}
