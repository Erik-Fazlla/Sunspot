// Corrects building heights off the main thread, so the map keeps moving.
import { applyHeights } from './realHeights'

export interface HeightJob {
  id: number
  tile: ArrayBuffer
  heights: ArrayBuffer
  x: number
  y: number
}
export type HeightAnswer = { id: number; tile: ArrayBuffer } | { id: number; error: string }

self.onmessage = ({ data }: MessageEvent<HeightJob>) => {
  let answer: HeightAnswer
  try {
    answer = { id: data.id, tile: applyHeights(data.tile, data.heights, data.x, data.y) }
  } catch (error) {
    answer = { id: data.id, error: String(error) }
  }
  self.postMessage(answer, { transfer: 'tile' in answer ? [answer.tile] : [] })
}
