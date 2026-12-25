import type { Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import type { Favourite } from './favourites'
import { answerHere, type HereAnswer } from './here'
import { mayStillShow, placeKey, rowWords, savedAnswer, savedMoment, savedView, type SavedRow } from './savedAnswers'
import { metersToDegrees } from './shadow'
import { zonedToUtc } from './time'

const TZ = 'Europe/Athens'
const DAY = '2026-12-25'
const POINT: Position = [23.7275, 37.9838]
const SEAT: Position = [23.7276, 37.9838]
const cafe: Favourite = { id: 'a', name: 'Kafeneio', kind: 'cafe', point: POINT, seat: SEAT }

const clock = (hour: number, minute = 0) => zonedToUtc(DAY, hour * 60 + minute, TZ)
const north = (metres: number): Position => [POINT[0], POINT[1] + metersToDegrees(0, metres, POINT[1]).dLat]
const moment = (hour: number, minute = 0) => savedMoment(clock(hour, minute), POINT, TZ)

const answer = (part: Partial<HereAnswer>): HereAnswer => ({
  state: 'sun', until: null, sunSide: null, sunset: '17:12', sunrise: '07:40', nearEdge: false, ...part,
})
const ready = (part: Partial<HereAnswer>, at = moment(14)) =>
  ({ status: 'ready', answer: answer(part), moment: at, buildings: [] }) satisfies SavedRow

describe('savedMoment', () => {
  it('is now while the sun is up, in steps of five minutes', () => {
    expect(moment(14, 7)).toEqual({ at: clock(14, 5), isNow: true, label: 'Right now' })
  })

  it('is the coming midday at night', () => {
    expect(moment(3)).toEqual({ at: clock(12), isNow: false, label: 'At 12:00' })
    expect(moment(20)).toEqual({ at: clock(36), isNow: false, label: 'Tomorrow at 12:00' })
  })

  it('is now where the sun does not rise at all', () => {
    const arctic = savedMoment(clock(12), [15.6, 78.2], TZ)
    expect(arctic).toEqual({ at: clock(12), isNow: true, label: 'Right now' })
    expect(rowWords(ready(answerHere([15.6, 78.2], [], arctic.at, TZ))).text).toBe('The sun is down')
  })
})

describe('mayStillShow', () => {
  it('keeps the previous answer when now moves on a step, not after hours away', () => {
    expect(mayStillShow(moment(14), moment(14, 5))).toBe(true)
    expect(mayStillShow(moment(10), moment(14))).toBe(false)
  })

  it('does not put an answer for now under a coming midday', () => {
    expect(mayStillShow(moment(17, 10), moment(17, 15))).toBe(false)
    expect(mayStillShow(moment(20), moment(21))).toBe(true)
    expect(mayStillShow(moment(3), moment(20))).toBe(false)
  })
})

describe('placeKey', () => {
  it('changes when the place is saved with another seat', () => {
    expect(placeKey({ ...cafe })).toBe(placeKey(cafe))
    expect(placeKey({ ...cafe, seat: north(5) })).not.toBe(placeKey(cafe))
  })
})

describe('savedAnswer', () => {
  it('answers for the seat, at the moment itself', () => {
    expect(savedAnswer(cafe, north(800), answer({}), clock(14))).toEqual({
      place: { id: 'a', name: 'Kafeneio', kind: 'cafe', point: POINT },
      point: SEAT,
      walk: 13,
      answer: answer({}),
      arrival: clock(14),
    })
  })

  it('has no walk when the user’s position is unknown or over an hour away', () => {
    const walk = (me: Position | null) => savedAnswer(cafe, me, answer({}), clock(14)).walk
    expect(walk(null)).toBeNull()
    expect(walk(north(3690))).toBe(60)
    expect(walk(north(3760))).toBeNull()
  })
})

describe('savedView', () => {
  it('says which moment the bar starts from', () => {
    expect(savedView(cafe, null, ready({}, moment(14))).heading).toBe('From now until sunset')
    const midday = savedView(cafe, null, ready({}, moment(20)))
    expect(midday.heading).toBe('From tomorrow at 12:00 until sunset')
    expect(midday.found.arrival).toEqual(clock(36))
  })
})

describe('rowWords', () => {
  it('says sun or shade and until when', () => {
    expect(rowWords(ready({ until: 15 * 60 + 50 }))).toEqual({ text: 'Sun until 15:50', tone: 'sun' })
    expect(rowWords(ready({ state: 'shade', until: 9 * 60 + 5 }))).toEqual({ text: 'Shade until 09:05', tone: 'shade' })
  })

  it('says sunset when nothing changes before it', () => {
    expect(rowWords(ready({}))).toEqual({ text: 'Sun until sunset', tone: 'sun' })
    expect(rowWords(ready({ state: 'shade' }))).toEqual({ text: 'Shade until sunset', tone: 'shade' })
  })

  it('has words for night, working and no map', () => {
    expect(rowWords(ready({ state: 'night' }))).toEqual({ text: 'The sun is down', tone: 'none' })
    expect(rowWords(null)).toEqual({ text: '…', tone: 'none' })
    expect(rowWords({ status: 'failed' })).toEqual({ text: 'No map', tone: 'none' })
  })
})
