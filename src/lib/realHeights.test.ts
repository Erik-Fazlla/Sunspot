import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader, PbfWriter } from 'pbf'
import { describe, expect, it } from 'vitest'
import { detailTile, hasHeights, heightUrl, heightUrlsForArea } from './heightTiles'
import { applyHeights } from './realHeights'

// Tile 14/9271/6320 is the odd-x, even-y quarter of its zoom-13 parent.
const X = 9271
const Y = 6320
const EXTENT = 4096

type Box = [x: number, y: number, size: number]
interface TestFeature {
  id: number
  height: number
  boxes: Box[]
  hole?: Box
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31)

/** A small vector tile with a building layer and an untouched road layer. */
function makeTile(features: TestFeature[]): ArrayBuffer {
  const pbf = new PbfWriter()
  const layer = (name: string, list: TestFeature[]) =>
    pbf.writeMessage(3, (_: null, w: PbfWriter) => {
      w.writeStringField(1, name)
      list.forEach((feature, i) =>
        w.writeMessage(2, (__: null, f: PbfWriter) => {
          f.writeVarintField(1, feature.id)
          f.writePackedVarint(2, [0, i])
          f.writeVarintField(3, 3)
          const geometry: number[] = []
          let cx = 0
          let cy = 0
          const ring = (points: [number, number][]) => {
            points.forEach(([x, y], k) => {
              if (k === 0) geometry.push(9)
              if (k === 1) geometry.push(((points.length - 1) << 3) | 2)
              geometry.push(zigzag(x - cx), zigzag(y - cy))
              cx = x
              cy = y
            })
            geometry.push(15)
          }
          for (const [x, y, s] of feature.boxes) ring([[x, y], [x + s, y], [x + s, y + s], [x, y + s]])
          if (feature.hole) {
            const [x, y, s] = feature.hole
            ring([[x, y], [x, y + s], [x + s, y + s], [x + s, y]])
          }
          f.writePackedVarint(4, geometry)
        }, null),
      )
      w.writeStringField(3, 'render_height')
      for (const { height } of list) w.writeMessage(4, (__: null, v: PbfWriter) => v.writeVarintField(4, height), null)
      w.writeVarintField(5, EXTENT)
      w.writeVarintField(15, 2)
    }, null)
  layer('building', features)
  layer('transportation', [{ id: 7, height: 1, boxes: [[0, 0, 50]] }])
  return pbf.finish().slice().buffer as ArrayBuffer
}

/** A height file holding points given in the zoom-14 tile's units. */
function makeHeights(points: [x: number, y: number, height: number][]): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(points.length * 4))
  points.forEach(([x, y, height], i) => {
    const px = Math.floor(((X % 2) * EXTENT + x) / 2)
    const py = Math.floor(((Y % 2) * EXTENT + y) / 2)
    view.setUint32(i * 4, ((px << 20) | (py << 8) | (height * 2)) >>> 0)
  })
  return view.buffer
}

function buildings(tile: ArrayBuffer) {
  const layer = new VectorTile(new PbfReader(new Uint8Array(tile))).layers.building
  return Array.from({ length: layer.length }, (_, i) => {
    const feature = layer.feature(i)
    return { id: feature.id, height: feature.properties.render_height, rings: feature.loadGeometry() }
  })
}

describe('applyHeights', () => {
  it('gives each building of a merged feature its own height and no shared id', () => {
    const tile = makeTile([{ id: 42, height: 5, boxes: [[100, 100, 60], [1000, 1000, 60]] }])
    const result = buildings(applyHeights(tile, makeHeights([[130, 130, 18.5], [1030, 1030, 12]]), X, Y))
    expect(result.map(({ height }) => height)).toEqual([18.5, 12])
    expect(result.map(({ id }) => id)).toEqual([undefined, undefined])
    expect(result[1].rings[0].map(({ x, y }) => [x, y])).toEqual([
      [1000, 1000],
      [1060, 1000],
      [1060, 1060],
      [1000, 1060],
      [1000, 1000],
    ])
  })

  it('keeps a height the map really knows, and the id of a single building', () => {
    const tile = makeTile([{ id: 42, height: 30, boxes: [[100, 100, 60]] }])
    expect(buildings(applyHeights(tile, makeHeights([[130, 130, 12]]), X, Y))).toMatchObject([{ id: 42, height: 30 }])
  })

  it('takes the first (largest) building when a footprint holds several', () => {
    const tile = makeTile([{ id: 1, height: 5, boxes: [[100, 100, 200]] }])
    const heights = makeHeights([[250, 250, 20], [120, 120, 4]])
    expect(buildings(applyHeights(tile, heights, X, Y))[0].height).toBe(20)
  })

  it('uses the middle height of the neighbours for a building not in the file', () => {
    const tile = makeTile([{ id: 1, height: 5, boxes: [[500, 500, 60]] }])
    const heights = makeHeights([[480, 520, 10], [580, 520, 16], [520, 580, 13]])
    expect(buildings(applyHeights(tile, heights, X, Y))[0].height).toBe(13)
  })

  it('leaves small sheds and lonely buildings at the map’s height', () => {
    const around: [number, number, number][] = [[480, 520, 10], [580, 520, 16], [520, 580, 13]]
    const shed = makeTile([{ id: 1, height: 5, boxes: [[500, 500, 8]] }])
    expect(buildings(applyHeights(shed, makeHeights(around), X, Y))[0].height).toBe(5)
    const lonely = makeTile([{ id: 1, height: 5, boxes: [[3000, 3000, 60]] }])
    expect(buildings(applyHeights(lonely, makeHeights(around), X, Y))[0].height).toBe(5)
  })

  it('ignores buildings from the other quarters of the height file', () => {
    // The same position one tile further west.
    const tile = makeTile([{ id: 1, height: 5, boxes: [[100, 100, 60]] }])
    expect(buildings(applyHeights(tile, makeHeights([[130 - EXTENT, 130, 25]]), X, Y))[0].height).toBe(5)
  })

  it('keeps courtyards', () => {
    const tile = makeTile([{ id: 1, height: 5, boxes: [[100, 100, 200]], hole: [150, 150, 50] }])
    const [building] = buildings(applyHeights(tile, makeHeights([[120, 120, 15]]), X, Y))
    expect(building.height).toBe(15)
    expect(building.rings).toHaveLength(2)
  })

  it('copies the other layers unchanged', () => {
    const tile = makeTile([{ id: 1, height: 5, boxes: [[100, 100, 60]] }])
    const { layers } = new VectorTile(new PbfReader(new Uint8Array(applyHeights(tile, makeHeights([]), X, Y))))
    expect(Object.keys(layers)).toEqual(['building', 'transportation'])
    expect(layers.transportation.feature(0).id).toBe(7)
  })
})

describe('height files', () => {
  it('exist for Athens and not for London', () => {
    expect(hasHeights(X >> 1, Y >> 1)).toBe(true)
    expect(hasHeights(4093, 2723)).toBe(false)
  })

  it('are addressed under the app’s own address', () => {
    expect(heightUrl(1, 2, 'https://example.org/Sunspot/')).toBe('https://example.org/Sunspot/heights/v1/1/2.bin')
    expect(heightUrlsForArea(37.9838, 23.7275, 1200, 'https://localhost/')).toContain(
      'https://localhost/heights/v1/4635/3160.bin',
    )
  })

  it('belong to zoom-14 map tiles only', () => {
    expect(detailTile('https://tiles.openfreemap.org/planet/20261220_080001_pt/14/9271/6320.pbf')).toEqual({ z: 14, x: X, y: Y })
    expect(detailTile('https://tiles.openfreemap.org/planet/20261220_080001_pt/13/4635/3160.pbf')).toBeNull()
    expect(detailTile('https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf')).toBeNull()
  })
})
