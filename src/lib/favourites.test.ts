import { describe, expect, it } from 'vitest'
import {
  addFavourite,
  isFavourite,
  moveFavourite,
  parseFavourites,
  readFavourites,
  toggleFavourite,
  writeFavourites,
  type Favourite,
} from './favourites'
import { ownPlace, type NearbyPlace, type PlaceAnswer } from './places'

const square: NearbyPlace = { id: 'a', name: 'Πλατεία Ναυαρίνου', kind: 'square', point: [22.9485, 40.632] }
const cafe: NearbyPlace = { id: 'b', name: 'Kafeneio', kind: 'cafe', point: [22.95, 40.633] }

const found = (place: NearbyPlace): PlaceAnswer => ({
  place,
  point: [place.point[0] + 0.0001, place.point[1]],
  walk: null,
  answer: { state: 'sun', until: null, sunset: null } as unknown as PlaceAnswer['answer'],
  arrival: new Date(0),
})

const saved = (place: NearbyPlace): Favourite => ({ ...place, seat: found(place).point })

describe('parseFavourites', () => {
  it('is empty for nothing and for junk', () => {
    for (const stored of [null, '', 'not json', 'null', '7', '{"id":"a"}']) expect(parseFavourites(stored)).toEqual([])
  })

  it('reads back what was stored', () => {
    const list = [saved(cafe), saved(square)]
    expect(parseFavourites(JSON.stringify(list))).toEqual(list)
  })

  it('drops incomplete and impossible entries and keeps the good ones', () => {
    const good = saved(square)
    const bad = [
      null,
      'x',
      [],
      { ...good, id: undefined },
      { ...good, name: ' ' },
      { ...good, kind: 'bar' },
      { ...good, point: undefined },
      { ...good, point: [22.9] },
      { ...good, point: [22.9, 140] },
      { ...good, seat: [200, 40] },
      { ...good, seat: ['22', '40'] },
    ]
    expect(parseFavourites(JSON.stringify([...bad, good]))).toEqual([good])
  })
})

describe('places of the user’s own', () => {
  const bench = ownPlace(' Bench ', [22.95, 40.633])

  it('are stored and read back', () => {
    const list = addFavourite([], found(bench))
    expect(list[0]).toMatchObject({ name: 'Bench', kind: 'own', point: [22.95, 40.633] })
    expect(parseFavourites(JSON.stringify(list))).toEqual(list)
  })

  it('are kept apart across a street and never doubled at one spot', () => {
    const across = ownPlace('Bench', [22.95, 40.6331])
    const list = addFavourite(addFavourite([saved(cafe)], found(bench)), found(across))
    expect(list.map(({ id }) => id)).toEqual([across.id, bench.id, cafe.id])
    expect(addFavourite(list, found(bench)).map(({ id }) => id)).toEqual([bench.id, across.id, cafe.id])
  })
})

describe('without storage', () => {
  it('reads nothing and says the list was not stored', () => {
    expect(readFavourites()).toEqual([])
    expect(writeFavourites([])).toBe(false)
  })
})

describe('toggleFavourite', () => {
  it('adds the newest first, with the place and the seat', () => {
    const list = toggleFavourite(toggleFavourite([], found(square)), found(cafe))
    expect(list).toEqual([saved(cafe), saved(square)])
  })

  it('knows and removes a square whose middle and id have shifted', () => {
    const shifted = { ...square, id: 'other', point: [22.9489, 40.6323] }
    const list = [saved(cafe), saved(square)]
    expect(isFavourite(list, shifted)).toBe(true)
    expect(toggleFavourite(list, found(shifted))).toEqual([saved(cafe)])
  })

  it('tells places of the same name far apart from each other', () => {
    const branch = { ...cafe, point: [22.96, 40.633] }
    expect(isFavourite([saved(cafe)], branch)).toBe(false)
    expect(toggleFavourite([saved(cafe)], found(branch))).toHaveLength(2)
  })
})

describe('moveFavourite', () => {
  const cafe: Favourite = { id: 'c', name: 'Kudu', kind: 'cafe', point: [23.7, 37.9], seat: [23.7001, 37.9] }
  const own: Favourite = { id: 'o', name: 'Bench', kind: 'own', point: [23.71, 37.91], seat: [23.71, 37.91] }

  it('moves one place in the same order, and is kept on the device', () => {
    const list = moveFavourite([own, cafe], own, [23.72, 37.92], [23.7201, 37.92])
    expect(list).toEqual([{ ...own, point: [23.72, 37.92], seat: [23.7201, 37.92], picked: true }, cafe])
    expect(parseFavourites(JSON.stringify(list))).toEqual(list)
  })

  it('leaves a place of the map where Nearby can recognise it', () => {
    const [moved] = moveFavourite([cafe], cafe, [23.7003, 37.9002], [23.7003, 37.9002])
    expect(moved).toMatchObject({ point: cafe.point, seat: [23.7003, 37.9002] })
    expect(isFavourite([moved], { id: 'x', name: 'Kudu', kind: 'cafe', point: cafe.point })).toBe(true)
  })
})
