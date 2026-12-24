import type { HeightAnswer, HeightJob } from './heightWorker'

const waiting = new Map<number, { resolve: (tile: ArrayBuffer) => void; reject: (error: Error) => void }>()
let worker: Worker | null = null
let nextId = 0

function startWorker(): Worker {
  const started = new Worker(new URL('./heightWorker.ts', import.meta.url), { type: 'module' })
  started.onmessage = ({ data }: MessageEvent<HeightAnswer>) => {
    const job = waiting.get(data.id)
    waiting.delete(data.id)
    if ('tile' in data) job?.resolve(data.tile)
    else job?.reject(new Error(data.error))
  }
  // The worker itself failed: nothing waiting will ever be answered.
  started.onerror = (event) => {
    for (const job of waiting.values()) job.reject(new Error(event.message || 'height worker failed'))
    waiting.clear()
    started.terminate()
    worker = null
  }
  return started
}

/** The map tile with real building heights (see realHeights.ts), worked out in a worker. */
export function withRealHeights(tile: ArrayBuffer, heights: ArrayBuffer, x: number, y: number): Promise<ArrayBuffer> {
  worker ??= startWorker()
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    // Copied, not handed over: the caller falls back to `tile` if this fails.
    worker!.postMessage({ id, tile, heights, x, y } satisfies HeightJob)
  })
}
