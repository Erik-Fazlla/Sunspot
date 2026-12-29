import { afterEach, describe, expect, it, vi } from 'vitest'
import { tileAt, storePolicy, storeKey } from './offlineArea'
import { fetchTreeSquare, quadkey, readSquares, treeUrl, unpackTrees } from './treeTiles'

/** A file with the full picture first, then its half-size copy, as the real ones have. */
function file(square: number, place: [number, number]): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(80_000))
  view.setUint32(0, 0x002a4949, true)
  view.setUint32(4, 8, true)
  const directory = (at: number, tags: [number, number, number][], next: number) => {
    view.setUint16(at, tags.length, true)
    tags.forEach(([tag, type, value], i) => {
      const entry = at + 2 + i * 12
      view.setUint16(entry, tag, true)
      view.setUint16(entry + 2, type, true)
      view.setUint32(entry + 4, 1, true)
      if (type === 3) view.setUint16(entry + 8, value, true)
      else view.setUint32(entry + 8, value, true)
    })
    view.setUint32(at + 2 + tags.length * 12, next, true)
  }
  directory(8, [[256, 3, 32768]], 200)
  directory(200, [[254, 4, 1], [256, 3, 16384], [259, 3, 8], [322, 3, 512], [324, 4, 1000], [325, 4, 6000]], 0)
  view.setUint32(1000 + square * 4, place[0], true)
  view.setUint32(6000 + square * 4, place[1], true)
  return view.buffer as ArrayBuffer
}

afterEach(() => vi.unstubAllGlobals())

describe('tree files', () => {
  it('are found by the name of their zoom-10 tile', () => {
    expect(quadkey(tileAt(37.9745, 23.7365, 10))).toBe('1221002033')
    const { x, y } = tileAt(37.9745, 23.7365, 15)
    const url = treeUrl({ x, y })
    expect(url).toBe(`https://data.source.coop/tge-labs/meta-chm-v2/chm/1221002033.tif?square=${x % 32},${y % 32}`)
    expect([storePolicy(url), storeKey(url)]).toEqual(['fixed', url])
  })

  it('tell where a square of the half-size picture is', () => {
    expect(readSquares(file(3 * 32 + 5, [90_000, 1234]))(5, 3)).toEqual([90_000, 1234])
    expect(() => readSquares(new ArrayBuffer(100))).toThrow()
  })

  it('are read in small parts and unpacked', async () => {
    const heights = new Uint8Array(512 * 512).fill(7, 0, 100)
    const packed = await new Response(new Blob([heights]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()
    const ranges: string[] = []
    vi.stubGlobal('fetch', async (_: string, { headers }: { headers: { Range: string } }) => {
      ranges.push(headers.Range)
      return new Response(ranges.length === 1 ? file(33, [90_000, packed.byteLength]) : packed, { status: 206 })
    })
    const url = 'https://data.source.coop/tge-labs/meta-chm-v2/chm/one.tif?square='
    const got = await unpackTrees(await (await fetchTreeSquare(`${url}1,1`)).arrayBuffer())
    expect(got).toEqual(heights)
    expect(ranges).toEqual(['bytes=0-79999', `bytes=90000-${90_000 + packed.byteLength - 1}`])
    // Nothing grows in this one, which needs no download.
    const none = await unpackTrees(await (await fetchTreeSquare(`${url}2,2`)).arrayBuffer())
    expect(Math.max(...none.subarray(0, 1000))).toBe(0)
    expect(ranges).toHaveLength(2)
  })

  it('never download a whole big file, and are empty at sea', async () => {
    vi.stubGlobal('fetch', async () => new Response('all of it', { status: 200 }))
    await expect(fetchTreeSquare('https://x/two.tif?square=0,0')).rejects.toThrow('200')
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
    expect((await (await fetchTreeSquare('https://x/sea.tif?square=0,0')).arrayBuffer()).byteLength).toBe(0)
  })
})
