// Draws trees and their shade into the canvases that the flat maps lay on the
// ground. A tree's shade is its crown seen at every height, each slice moved
// along by the shadow of that height.

import type { Position } from 'geojson'
import type { BBox, GroundOffset } from './shadow'
import type { ShadowExtent } from './shadowCanvas'
import { canopyPixel, MIN_TREE_M, TRUNK_SHARE, type Canopy } from './trees'

type Project = (position: Position) => [number, number]

/** Metres between two slices of a crown. */
const SLICE_M = 2

/** The part of a square inside a box, in whole pixels: [left, top, right, bottom]. */
export function pixelsWithin(canopy: Canopy, [west, south, east, north]: BBox): BBox {
  const from = canopyPixel(canopy, [west, north])
  const to = canopyPixel(canopy, [east, south])
  const within = (value: number) => Math.min(canopy.size, Math.max(0, value))
  return [within(Math.floor(from.px)), within(Math.floor(from.py)), within(Math.ceil(to.px)), within(Math.ceil(to.py))]
}

/** Paint the pixels of `canopy` for which `isIn` holds; null when there are none. */
function maskOf(canopy: Canopy, [left, top, right, bottom]: BBox, color: number, isIn: (height: number) => boolean) {
  const width = right - left
  const height = bottom - top
  if (width <= 0 || height <= 0) return null
  // One answer per height, so the millions of pixels only look it up.
  const wanted = Array.from({ length: 256 }, (_, metres) => metres >= MIN_TREE_M && isIn(metres))
  const image = new ImageData(width, height)
  const pixels = new Uint32Array(image.data.buffer)
  let any = false
  for (let row = 0; row < height; row++) {
    const start = (top + row) * canopy.size + left
    for (let column = 0; column < width; column++) {
      if (!wanted[canopy.heights[start + column]]) continue
      pixels[row * width + column] = color
      any = true
    }
  }
  if (!any) return null
  const mask = document.createElement('canvas')
  mask.width = width
  mask.height = height
  mask.getContext('2d')!.putImageData(image, 0, 0)
  return mask
}

/** "#rrggbb" the way a canvas keeps it in memory. */
const packed = (color: string) => {
  const rgb = Number.parseInt(color.slice(1), 16)
  return (0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | (rgb >> 16)) >>> 0
}

function placed(canopy: Canopy, project: Project, [left, top, right, bottom]: BBox): [number, number, number, number] {
  const world = 2 ** canopy.z
  const corner = (column: number, row: number): Position => [
    ((canopy.x + column / canopy.size) / world) * 360 - 180,
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (canopy.y + row / canopy.size)) / world))) * 180) / Math.PI,
  ]
  const [x, y] = project(corner(left, top))
  const [endX, endY] = project(corner(right, bottom))
  return [x, y, endX - x, endY - y]
}

const boxOf = ({ west, south, east, north }: ShadowExtent): BBox => [west, south, east, north]

/** The crowns themselves. */
export function paintTrees(painter: CanvasRenderingContext2D, canopies: Canopy[], extent: ShadowExtent, project: Project, color: string) {
  for (const canopy of canopies) {
    const part = pixelsWithin(canopy, boxOf(extent))
    const mask = maskOf(canopy, part, packed(color), () => true)
    if (mask) painter.drawImage(mask, ...placed(canopy, project, part))
  }
}

/** Their shade. `perMetre` is the shadow of one metre of height, in degrees. */
export function paintTreeShade(
  painter: CanvasRenderingContext2D,
  canopies: Canopy[],
  extent: ShadowExtent,
  project: Project,
  perMetre: GroundOffset,
  longestM: number,
  color: string,
) {
  const [x0, y0] = project([extent.west, extent.north])
  const [x1, y1] = project([extent.west + perMetre.dLon, extent.north + perMetre.dLat])
  const [moveX, moveY] = [x1 - x0, y1 - y0]
  for (const canopy of canopies) {
    const part = pixelsWithin(canopy, boxOf(extent))
    const box = placed(canopy, project, part)
    const pixel = box[2] / Math.max(1, part[2] - part[0])
    // Close enough together that a low sun leaves no gaps.
    const steps = Math.max(1, Math.ceil((SLICE_M * Math.hypot(moveX, moveY)) / Math.max(1, pixel)))
    for (let from = MIN_TREE_M * TRUNK_SHARE; from < Math.min(canopy.tallest, longestM); from += SLICE_M) {
      const middle = from + SLICE_M / 2
      const mask = maskOf(canopy, part, packed(color), (height) => middle >= height * TRUNK_SHARE && middle <= height)
      if (!mask) continue
      for (let i = 0; i < steps; i++) {
        const height = from + (SLICE_M * (i + 0.5)) / steps
        painter.drawImage(mask, box[0] + moveX * height, box[1] + moveY * height, box[2], box[3])
      }
    }
  }
}
