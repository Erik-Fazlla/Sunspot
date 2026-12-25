import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import { answerPlace, type NearbyPlace } from './places'
import { makeBuilding, metersToDegrees, type Building, type Ring } from './shadow'
import { stayLonger, sunEnd } from './stayLonger'
import { zonedToUtc } from './time'

const ATHENS = { lat: 37.9838, lon: 23.7275 }
const TZ = 'Europe/Athens'

function at(east: number, north: number): Position {
  const { dLon, dLat } = metersToDegrees(east, north, ATHENS.lat)
  return [ATHENS.lon + dLon, ATHENS.lat + dLat]
}
const rect = (w: number, s: number, e: number, n: number): Ring => [at(w, s), at(e, s), at(e, n), at(w, n), at(w, s)]
const me = at(0, 0)
const noon = zonedToUtc('2026-12-25', 12 * 60, TZ)
const place = (name: string, east: number, north: number, kind: NearbyPlace['kind'] = 'cafe'): NearbyPlace => ({
  id: name,
  name,
  kind,
  point: at(east, north),
})
/** A wall west of a place: the farther south it reaches, the earlier it takes the sun. */
const wallWestOf = (east: number, north: number, south: number): Building =>
  makeBuilding(rect(east - 30, north - south, east - 20, north + 40), 40)

// Walls and places are far enough apart not to shade each other.
const short = place('short', 0, 100)
const medium = place('medium', 0, 300)
const open = place('open', 0, 600)
const dark = place('dark', 300, 50)
const around = {
  buildings: [wallWestOf(0, 100, 60), wallWestOf(0, 300, 20), makeBuilding(rect(240, 0, 360, 30), 40)],
  streets: [],
}
const endOf = (where: NearbyPlace) => sunEnd(answerPlace(where, me, around, noon, true, TZ)!)
const SUNSET = 17 * 60 + 12
const ask = (places: NearbyPlace[], until: number, cancelled?: () => boolean) =>
  stayLonger(places, around, me, { at: noon, until, timeZone: TZ }, cancelled)

describe('stayLonger', () => {
  it('is tested on places that lose the sun one after the other', () => {
    expect(endOf(short)).toBeGreaterThan(13 * 60)
    expect(endOf(medium)).toBeGreaterThan(endOf(short) + 15)
    expect(endOf(medium)).toBeLessThan(SUNSET - 15)
    expect(answerPlace(open, me, around, noon, true, TZ)?.answer.until).toBeNull()
    expect(answerPlace(dark, me, around, noon, true, TZ)?.answer.state).toBe('shade')
  })

  it('takes the closest place that gains half an hour, not a farther one with more', async () => {
    const places = [open, medium, short]
    expect((await ask(places, endOf(short) - 30))?.place.name).toBe('short')
    expect((await ask(places, endOf(short) - 29))?.place.name).not.toBe('short')
  })

  it('falls back to the longest sun when that gains a quarter of an hour', async () => {
    const until = endOf(medium) - 15
    expect((await ask([short, medium], until))?.place.name).toBe('medium')
    // Both gain enough, neither half an hour: the longer one wins over the closer one.
    const twin = place('later', 0, 500)
    const later = { ...around, buildings: [...around.buildings, wallWestOf(0, 500, 19)] }
    const result = await stayLonger([medium, twin], later, me, { at: noon, until, timeZone: TZ })
    expect(result?.place.name).toBe('later')
    expect(sunEnd(result!) - until).toBeLessThan(30)
    expect(sunEnd(result!)).toBeGreaterThan(endOf(medium))
  })

  it('finds nothing when no place gains enough', async () => {
    expect(await ask([short, medium], endOf(medium) - 14)).toBeNull()
    expect(await ask([open], SUNSET - 14)).toBeNull()
    expect(await ask([], 13 * 60)).toBeNull()
  })

  it('counts sun without an end as sun until sunset', async () => {
    const result = await ask([medium, open], SUNSET - 15)
    expect(result?.place.name).toBe('open')
    expect(result?.answer.until).toBeNull()
    expect(sunEnd(result!)).toBe(SUNSET)
  })

  it('ignores places in the shade on arrival, and places too far to walk', async () => {
    expect(await ask([dark, place('far', 0, 900)], 13 * 60)).toBeNull()
    expect((await ask([dark, open], 13 * 60))?.place.name).toBe('open')
  })

  it('looks past the closest cafés only for parks and squares', async () => {
    const sameEnd = Array.from({ length: 40 }, (_, i) => place(`café ${i}`, 0, 300 + i / 100))
    const until = endOf(medium) - 10
    expect(await ask([...sameEnd, open], until)).toBeNull()
    expect((await ask([...sameEnd, { ...open, kind: 'park' }], until))?.place.name).toBe('open')
  })

  it('gives nothing once the question has changed', async () => {
    expect(await ask([open], 13 * 60, () => true)).toBeNull()
  })
})
