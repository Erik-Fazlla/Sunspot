import { describe, expect, it } from 'vitest'
import type { Favourite } from './favourites'
import { chosenPlaces, parseChoice, toggleChoice, widgetPlaces } from './widgetChoice'

const place = (name: string, i: number): Favourite => ({ id: name, name, kind: 'own', point: [23 + i, 38], seat: [23 + i, 38] })
const saved = ['a', 'b', 'c', 'd', 'e', 'f'].map(place)
const names = (list: Favourite[]) => list.map(({ name }) => name).join('')
const tap = (choice: string[], ...taps: number[]) => taps.reduce((now, i) => toggleChoice(saved, now, saved[i]), choice)

describe('widget choice', () => {
  it('is the newest places until something is chosen', () => {
    expect(names(widgetPlaces(saved, []))).toBe('abcde')
  })

  it('keeps the order of the taps, and a second tap takes a place off', () => {
    expect(names(widgetPlaces(saved, tap([], 5, 1, 3)))).toBe('fbd')
    expect(names(widgetPlaces(saved, tap([], 5, 1, 3, 5)))).toBe('bd')
    expect(tap([], 2, 2)).toEqual([])
  })

  it('stops at five', () => {
    expect(names(chosenPlaces(saved, tap([], 5, 4, 3, 2, 1, 0)))).toBe('fedcb')
  })

  it('forgets places that are no longer saved', () => {
    const choice = tap([], 1, 2)
    expect(names(widgetPlaces(saved.slice(2), choice))).toBe('c')
    expect(names(widgetPlaces(saved.slice(3), choice))).toBe('def')
    // Their room is free again.
    expect(toggleChoice(saved.slice(2), choice, saved[4])).toHaveLength(2)
  })

  it('survives broken storage', () => {
    expect(parseChoice('{')).toBeNull()
    expect(parseChoice('{"a":1}')).toBeNull()
    expect(parseChoice('["x",3]')).toEqual(['x'])
  })
})
