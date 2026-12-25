import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Favourite } from './favourites'
import type { Place } from './geocode'
import { createKeeper, isComplete, planAreas, wantedAreas } from './keptAreas'
import { savedPlaceId, unsharedKeys, type SavedPlace } from './savedPlaces'

const NOW = new Date(2026, 9, 14, 12)

const favourite = (name: string, lat: number, lon: number): Favourite => ({
  id: name,
  name,
  kind: 'park',
  point: [lon, lat],
  seat: [lon, lat],
})
const area = (label: string, lat: number, lon: number, keys: string[] = [], savedAt = NOW): SavedPlace => ({
  id: savedPlaceId(lat, lon),
  label,
  lat,
  lon,
  savedAt: savedAt.toISOString(),
  keys,
  bytes: 1,
})

const A = favourite('A', 40.632, 22.948)
const NEXT_TO_A = favourite('Next to A', 40.6321, 22.9481)
const B = favourite('B', 40.7, 23)
const names = (list: { label: string }[]) => list.map(({ label }) => label)

describe('planAreas', () => {
  it('fetches what is missing and drops what is no longer wanted', () => {
    const plan = planAreas({ favourites: [A, B], offline: true }, [area('B', 40.7, 23), area('C', 41, 24)], NOW)
    expect(names(plan.fetch)).toEqual(['A'])
    expect(names(plan.drop)).toEqual(['C'])
  })

  it('shares one area between favourites next to each other', () => {
    expect(names(wantedAreas([A, NEXT_TO_A]))).toEqual(['A'])
    const kept = [area('A', 40.632, 22.948)]
    expect(planAreas({ favourites: [NEXT_TO_A], offline: true }, kept, NOW)).toEqual({ fetch: [], drop: [] })
  })

  it('drops everything when the setting is off', () => {
    const kept = [area('A', 40.632, 22.948), area('B', 40.7, 23)]
    expect(planAreas({ favourites: [A, B], offline: false }, kept, NOW)).toEqual({ fetch: [], drop: kept })
  })

  it('finishes missing areas first, then renews those of an earlier day', () => {
    const old = area('A', 40.632, 22.948, [], new Date(2026, 9, 13, 12))
    const half = { ...area('B', 40.7, 23), savedAt: '' }
    expect(names(planAreas({ favourites: [A, B], offline: true }, [old, half], NOW).fetch)).toEqual(['B', 'A'])
  })
})

describe('createKeeper', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
  afterEach(() => void vi.restoreAllMocks())

  /** A device whose files are the names in `files`; a save waits until `finish` or `fail` when `slow`. */
  function device({ slow = false, kept = [] as SavedPlace[], planner = [] as SavedPlace[] } = {}) {
    const files = new Set([...kept, ...planner].flatMap(({ keys }) => keys))
    const waiting: { finish: () => void; fail: () => void }[] = []
    const saves: string[] = []
    let stored = kept
    let active = 0
    let mostActive = 0
    let failing = false
    const keeper = createKeeper({
      save: async (place: Place, onFiles, onProgress) => {
        saves.push(place.label)
        mostActive = Math.max(mostActive, ++active)
        try {
          const id = savedPlaceId(place.lat, place.lon)
          const keys = ['style', `tile ${id}`]
          onFiles(keys)
          files.add('style')
          onProgress(1, 2)
          if (slow) await new Promise<void>((finish, reject) => waiting.push({ finish, fail: () => reject(new Error()) }))
          if (failing) throw new Error('no connection')
          files.add(keys[1])
          return { ...place, id, savedAt: NOW.toISOString(), keys, bytes: 1 }
        } finally {
          active--
        }
      },
      forget: async (removed, remaining) => unsharedKeys(removed, remaining).forEach((key) => files.delete(key)),
      read: () => kept,
      write: (areas) => (stored = areas),
      now: () => NOW,
    })
    keeper.setPlannerAreas(planner)
    return {
      keeper,
      files,
      waiting,
      saves,
      stored: () => stored,
      mostActive: () => mostActive,
      setFailing: (on: boolean) => (failing = on),
      want: (favourites: Favourite[], { offline = true, online = true } = {}) =>
        keeper.want({ favourites, offline, online }),
    }
  }
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

  it('saves every area once, one after another, also when asked twice', async () => {
    const phone = device()
    phone.want([A, NEXT_TO_A, B])
    phone.want([A, NEXT_TO_A, B])
    await settle()
    expect(phone.saves).toEqual(['A', 'B'])
    expect(phone.mostActive()).toBe(1)
    expect(names(phone.stored())).toEqual(['A', 'B'])
    expect(phone.keeper.state()).toEqual({ status: 'idle' })
  })

  it('leaves no files of a place removed while they were downloading', async () => {
    const phone = device({ slow: true })
    phone.want([A])
    await settle()
    expect(phone.keeper.state()).toEqual({ status: 'saving', done: 1, total: 2 })
    phone.want([B])
    phone.waiting[0].finish()
    await settle()
    phone.waiting[1].finish()
    await settle()
    expect(names(phone.stored())).toEqual(['B'])
    expect([...phone.files].sort()).toEqual(['style', 'tile 40.700,23.000'])
    expect(phone.mostActive()).toBe(1)
  })

  it('also cleans up when that download fails', async () => {
    const phone = device({ slow: true })
    phone.want([A])
    await settle()
    phone.want([])
    phone.waiting[0].fail()
    await settle()
    expect(phone.stored()).toEqual([])
    expect(phone.files.size).toBe(0)
    expect(phone.keeper.state()).toEqual({ status: 'idle' })
  })

  it('lists an area before its files arrive, so a closed app can still remove them', async () => {
    const phone = device({ slow: true })
    phone.want([A])
    await settle()
    expect(phone.stored().map(isComplete)).toEqual([false])
    expect(phone.stored()[0].keys).toContain('style')
  })

  it('keeps an area until the last favourite in it is gone', async () => {
    const phone = device()
    phone.want([A, NEXT_TO_A])
    await settle()
    phone.want([NEXT_TO_A])
    await settle()
    expect(phone.files.size).toBe(2)
    phone.want([])
    await settle()
    expect(phone.files.size).toBe(0)
  })

  it('drops all areas when switched off, but never a file the planner needs', async () => {
    const planner = [area('Mine', 40.632, 22.948, ['style', 'tile 40.632,22.948'])]
    const phone = device({ planner })
    phone.want([A, B])
    await settle()
    phone.want([A, B], { offline: false, online: false })
    await settle()
    expect(phone.stored()).toEqual([])
    expect([...phone.files].sort()).toEqual(['style', 'tile 40.632,22.948'])
  })

  it('uses the planner areas as they are when the files go', async () => {
    const phone = device()
    phone.want([A])
    await settle()
    phone.keeper.setPlannerAreas([area('Just saved', 40.7, 23, ['style'])])
    phone.want([])
    await settle()
    expect([...phone.files]).toEqual(['style'])
  })

  it('says so after a failure, does not go on trying, and tries again when asked', async () => {
    const phone = device()
    phone.setFailing(true)
    phone.want([A])
    await settle()
    expect(phone.saves).toEqual(['A'])
    expect(phone.keeper.state()).toEqual({
      status: 'error',
      message: 'The files for A could not be saved. Sunspot tries again when there is a connection.',
    })
    phone.setFailing(false)
    phone.want([A])
    await settle()
    expect(phone.keeper.state()).toEqual({ status: 'idle' })
    expect(phone.stored().map(isComplete)).toEqual([true])
  })

  it('does not start without a connection', async () => {
    const phone = device()
    phone.want([A, B], { online: false })
    await settle()
    expect(phone.saves).toEqual([])
    expect(phone.keeper.state()).toEqual({
      status: 'error',
      message: 'The files for A and 1 more place are not saved yet. Sunspot saves them when there is a connection.',
    })
  })

  it('keeps an older area that could not be renewed', async () => {
    const old = area('A', 40.632, 22.948, ['style', 'tile 40.632,22.948'], new Date(2026, 9, 13, 12))
    const phone = device({ kept: [old] })
    phone.setFailing(true)
    phone.want([A])
    await settle()
    expect(phone.stored()).toEqual([old])
    expect(phone.keeper.state()).toEqual({ status: 'idle' })
  })
})
