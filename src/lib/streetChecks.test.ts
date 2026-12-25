import { describe, expect, it } from 'vitest'
import { countRight, parseStreetChecks, streetChecksText, type StreetCheck } from './streetChecks'

const check = (over: Partial<StreetCheck> = {}): StreetCheck => ({
  at: '2026-12-25T12:00:00.000Z',
  lat: 37.98381,
  lon: 23.72751,
  accuracyM: 8.4,
  said: 'sun',
  saw: 'sun',
  nearEdge: false,
  ...over,
})

describe('street checks', () => {
  it('counts the answers the app got right', () => {
    expect(countRight([check(), check({ saw: 'shade' }), check({ said: 'shade', saw: 'shade' })])).toBe(2)
  })

  it('survives a round trip and drops anything broken', () => {
    const list = [check(), check({ accuracyM: null, nearEdge: true })]
    expect(parseStreetChecks(JSON.stringify(list))).toEqual(list)
    expect(parseStreetChecks(JSON.stringify([null, { ...check(), saw: 'fog' }, check()]))).toEqual([check()])
    expect(parseStreetChecks('not json')).toEqual([])
    expect(parseStreetChecks(null)).toEqual([])
  })

  it('writes a list that shows what went wrong and where', () => {
    expect(streetChecksText([check(), check({ saw: 'shade', accuracyM: null, nearEdge: true })])).toBe(
      [
        'Sunspot street check: 1 right of 2',
        'right | app sun | saw sun | 2026-12-25T12:00:00.000Z | 37.98381, 23.72751 | ±8 m',
        'WRONG | app sun | saw shade | 2026-12-25T12:00:00.000Z | 37.98381, 23.72751 | marked by hand | near an edge',
      ].join('\n'),
    )
  })
})
