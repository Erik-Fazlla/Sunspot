import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import {
  answerPlace,
  distanceM,
  firstChoice,
  frontOf,
  isSamePlace,
  isWorthIt,
  placesFrom,
  placesWorthIt,
  timeChoices,
  walkMinutes,
  type NearbyPlace,
  type PlaceFeature,
  type Street,
} from './places'
import { makeBuilding, metersToDegrees, pointInRing, type Ring } from './shadow'
import { zonedToUtc } from './time'

const ATHENS = { lat: 37.9838, lon: 23.7275 }
const TZ = 'Europe/Athens'
const DAY = '2026-12-25'

function at(east: number, north: number): Position {
  const { dLon, dLat } = metersToDegrees(east, north, ATHENS.lat)
  return [ATHENS.lon + dLon, ATHENS.lat + dLat]
}
const rect = (w: number, s: number, e: number, n: number): Ring => [at(w, s), at(e, s), at(e, n), at(w, n), at(w, s)]
const moment = (hour: number, minute = 0) => zonedToUtc(DAY, hour * 60 + minute, TZ)
const me = at(0, 0)
const place = (name: string, east: number, north: number, kind: NearbyPlace['kind'] = 'cafe'): NearbyPlace => ({
  id: name,
  name,
  kind,
  point: at(east, north),
})
const poi = (name: string, kind: string, ...points: Position[]): PlaceFeature => ({ layer: 'poi', name, class: kind, points })
const street = (name: string, ...points: Position[]): PlaceFeature => ({ layer: 'street', name, class: 'minor', points })

describe('placesFrom', () => {
  it('keeps named cafés, parks and squares, and nothing else', () => {
    const places = placesFrom([
      poi('Καφενείο', 'cafe', at(0, 0)),
      poi('Πλατεία Μαβίλη', 'park', at(50, 0)),
      poi('Πεδίον του Άρεως', 'park', at(300, 0)),
      poi('Πλατεία Συντάγματος', 'attraction', at(-300, 0)),
      poi('Old Parliament', 'attraction', at(9, 9)),
      poi('Eurobank', 'bank', at(1, 1)),
      poi('', 'cafe', at(2, 2)),
      street('Οδός Ερμού', at(0, 5), at(80, 5)),
    ])
    expect(places.map(({ name, kind }) => [name, kind])).toEqual([
      ['Καφενείο', 'cafe'],
      ['Πλατεία Μαβίλη', 'square'],
      ['Πεδίον του Άρεως', 'park'],
      ['Πλατεία Συντάγματος', 'square'],
    ])
  })

  it('counts a place seen in two tiles once, but keeps two branches of a chain', () => {
    const places = placesFrom([
      poi('Coffee Island', 'cafe', at(0, 0)),
      poi('Coffee Island', 'cafe', at(3, 0)),
      poi('Coffee Island', 'cafe', at(200, 0)),
    ])
    expect(places).toHaveLength(2)
  })

  it('finds a square that is only on the map as the streets around it', () => {
    const [square, ...rest] = placesFrom([
      street('Πλατεία Εξαρχείων', at(0, 0), at(60, 0)),
      street('Πλατεία Εξαρχείων', at(60, 40), at(0, 40)),
    ])
    expect(rest).toEqual([])
    expect(square.kind).toBe('square')
    expect(distanceM(square.point, at(30, 20))).toBeLessThan(1)
  })

  it('does not list a square twice when it is both a place and a street name', () => {
    const places = placesFrom([
      street('Πλ. Αιγύπτου', at(0, 0), at(60, 0)),
      poi('Πλατεία Αιγύπτου', 'park', at(30, 20)),
    ])
    expect(places).toHaveLength(1)
    expect(places[0].point).toEqual(at(30, 20))
  })
})

describe('frontOf', () => {
  // A café 5 m from its back wall (west) and 12 m from the street (east).
  const house = makeBuilding(rect(-5, -30, 12, 30), 15)
  const road: Street = [...at(18, -50), ...at(18, 50)] as Street

  it('puts the tables on the street side, not at the closest wall', () => {
    const front = frontOf(me, [house], [road])
    expect(pointInRing(front, house.ring)).toBe(false)
    expect(front[0]).toBeGreaterThan(at(12, 0)[0])
    expect(front[0]).toBeLessThan(at(18, 0)[0])
  })

  it('leaves a café that is already outdoors where it is', () => {
    expect(frontOf(at(-20, 0), [house], [road])).toEqual(at(-20, 0))
  })

  it('falls back to the nearest open ground without a street', () => {
    expect(pointInRing(frontOf(me, [house], []), house.ring)).toBe(false)
  })
})

describe('answerPlace and isWorthIt', () => {
  const open = { buildings: [], streets: [] }

  it('judges the sun at the time of arrival, not of leaving', () => {
    const far = answerPlace(place('far', 600, 0), me, open, moment(14), true, TZ)!
    expect(far.walk).toBe(walkMinutes(600))
    expect(far.arrival.getTime() - moment(14).getTime()).toBe(far.walk! * 60_000)
    expect(answerPlace(place('far', 600, 0), me, open, moment(14), false, TZ)?.arrival).toEqual(moment(14))
  })

  it('is not worth a walk when the sun is about to go', () => {
    const near = place('near', 50, 0)
    // Sunset is at 17:12.
    expect(isWorthIt(answerPlace(near, me, open, moment(16, 50), true, TZ)!, 'sun', TZ)).toBe(true)
    expect(isWorthIt(answerPlace(near, me, open, moment(17, 2), true, TZ)!, 'sun', TZ)).toBe(false)
    expect(isWorthIt(answerPlace(near, me, open, moment(14), true, TZ)!, 'shade', TZ)).toBe(false)
  })
})

describe('placesWorthIt', () => {
  const wall = makeBuilding(rect(80, -40, 160, -10), 40)
  const around = { buildings: [wall], streets: [] }
  const when = { at: moment(12, 25), onTheWay: false, want: 'sun' as const, timeZone: TZ, cafes: 2 }
  const places = [
    place('c3', 0, 300),
    place('park', 0, 500, 'park'),
    place('c1', 0, 100),
    place('behind the wall', 120, 5),
    place('c2', 0, 200),
    place('too far', 0, 900),
  ]

  it('lists places in the sun, closest first, and limits only the cafés', async () => {
    const result = await placesWorthIt(places, around, me, when)
    expect(result?.found.map(({ place: { name } }) => name)).toEqual(['c1', 'c2', 'park'])
    expect(result?.more).toBe(true)
  })

  it('lists the shaded ones for shade', async () => {
    const result = await placesWorthIt(places, around, me, { ...when, want: 'shade' })
    expect(result?.found.map(({ place: { name } }) => name)).toEqual(['behind the wall'])
    expect(result?.more).toBe(false)
  })

  it('gives nothing once the question has changed', async () => {
    expect(await placesWorthIt(places, around, me, when, () => true)).toBeNull()
  })
})

describe('timeChoices', () => {
  const labels = (now: Date) => timeChoices(now, me, TZ).map(({ label }) => label)

  it('offers now and the rest of the daylight, then tomorrow', () => {
    const list = labels(moment(14, 10))
    expect(list.slice(0, 5)).toEqual(['Now', '15:00', '16:00', 'Tomorrow 08:00', 'Tomorrow 09:00'])
    expect(list.at(-1)).toBe('Tomorrow 16:00')
  })

  it('has no "now" after dark and starts at midday tomorrow', () => {
    const choices = timeChoices(moment(18), me, TZ)
    expect(choices.some(({ value }) => value === 'now')).toBe(false)
    expect(firstChoice(choices)).toEqual({
      value: String(zonedToUtc('2026-12-26', 12 * 60, TZ).getTime()),
      label: 'Tomorrow 12:00',
    })
  })

  it('means today, not tomorrow, just after midnight', () => {
    expect(firstChoice(timeChoices(moment(0, 5), me, TZ))?.label).toBe('12:00')
    expect(firstChoice(timeChoices(moment(23, 59), me, TZ))?.label).toBe('Tomorrow 12:00')
  })
})

describe('isSamePlace', () => {
  it('knows a square again when its middle has shifted, but not another café of the chain', () => {
    expect(isSamePlace(place('Πλατεία Μαβίλη', 0, 0, 'square'), place('Πλ. Μαβίλη', 90, 0, 'square'))).toBe(true)
    expect(isSamePlace(place('Γρηγόρης', 0, 0), place('Γρηγόρης', 90, 0))).toBe(false)
    expect(isSamePlace(place('Γρηγόρης', 0, 0), place('Γρηγόρης', 9, 0))).toBe(true)
    expect(isSamePlace(place('Άλσος', 0, 0, 'park'), place('Άλσος', 0, 0))).toBe(false)
  })
})
