import { describe, expect, it } from 'vitest'
import { isFavourite, parseFavourites, readFavourites, toggleFavourite, writeFavourites, type Favourite } from './favourites'
import type { NearbyPlace, PlaceAnswer } from './places'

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
