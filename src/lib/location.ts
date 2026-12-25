// Finding where the user is. In a browser this is the page's own location
// request. Inside the Android app the request goes to Android itself through
// the Capacitor plugin: the web view's version gives up after a few seconds,
// often while the permission question is still on screen.

import { Capacitor } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'

export type LocationFailure = 'denied' | 'switched-off' | 'unavailable'

/** What the user is told when the location cannot be found. */
export const LOCATION_MESSAGES: Record<LocationFailure, string> = {
  denied: 'Location permission was denied, so the map stays where it is.',
  'switched-off': 'Location is switched off on this device. Turn it on, or search for a place instead.',
  unavailable: 'Could not get your location. Search for a place instead.',
}

export class LocationError extends Error {
  readonly reason: LocationFailure
  /** What the device itself reported, for telling one failure from another. */
  readonly detail: string | null
  constructor(reason: LocationFailure, detail: string | null = null) {
    super(LOCATION_MESSAGES[reason])
    this.reason = reason
    this.detail = detail
  }
}

/** A phone may need a while for its first fix, more so indoors. */
const TIMEOUT_MS = 20_000
/** How long the quick, network-based attempt gets before GPS is tried. */
const QUICK_TIMEOUT_MS = 8_000
/** A position this recent is good enough to centre a map on. */
const MAX_AGE_MS = 10 * 60 * 1000

export interface Position {
  lat: number
  lon: number
}

/** The text a failed location request came with, if any. */
export function failureDetail(error: unknown): string | null {
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' && message.trim() ? message.trim() : null
}

/** Turns whatever a location request failed with into one of the three reasons. */
export function locationFailure(error: unknown): LocationFailure {
  const details = error as { code?: unknown } | null
  const message = failureDetail(error) ?? ''
  if (/not enabled|disabled|switched off/i.test(message)) return 'switched-off'
  // Browsers report a denied permission as code 1.
  if (details?.code === 1 || /denied|permission/i.test(message)) return 'denied'
  return 'unavailable'
}

async function nativePosition(): Promise<Position> {
  // Asks Android for the permission if it has not been answered yet.
  const permission = await Geolocation.requestPermissions()
  if (permission.location !== 'granted' && permission.coarseLocation !== 'granted') throw new LocationError('denied')
  const attempt = (enableHighAccuracy: boolean, timeout: number) =>
    Geolocation.getCurrentPosition({ enableHighAccuracy, timeout, maximumAge: MAX_AGE_MS })
  try {
    // Wi-Fi and mobile masts first: quick, and precise enough to centre a map.
    const { coords } = await attempt(false, QUICK_TIMEOUT_MS)
    return { lat: coords.latitude, lon: coords.longitude }
  } catch (error) {
    if (locationFailure(error) !== 'unavailable') throw error
    // Some phones have that switched off and only answer through GPS.
    const { coords } = await attempt(true, TIMEOUT_MS)
    return { lat: coords.latitude, lon: coords.longitude }
  }
}

/** A position good enough to say which side of a shadow someone stands on. */
export interface ExactPosition extends Position {
  /** The radius the device is fairly sure of, in metres. */
  accuracyM: number
}

/** GPS outdoors settles within this; indoors it often never does. */
const EXACT_TIMEOUT_MS = 15_000
/** Someone walking is a few steps away after this long. */
const EXACT_MAX_AGE_MS = 3_000

function browserPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new LocationError('unavailable'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude }),
      reject,
      { timeout: TIMEOUT_MS, maximumAge: MAX_AGE_MS },
    )
  })
}

async function nativeExactPosition(): Promise<ExactPosition> {
  const permission = await Geolocation.requestPermissions()
  if (permission.location !== 'granted' && permission.coarseLocation !== 'granted') throw new LocationError('denied')
  const attempt = async (enableHighAccuracy: boolean, timeout: number, maximumAge: number) => {
    const { coords } = await Geolocation.getCurrentPosition({ enableHighAccuracy, timeout, maximumAge })
    return { lat: coords.latitude, lon: coords.longitude, accuracyM: coords.accuracy }
  }
  try {
    return await attempt(true, EXACT_TIMEOUT_MS, EXACT_MAX_AGE_MS)
  } catch (error) {
    if (locationFailure(error) !== 'unavailable') throw error
    // No satellites, indoors say: a rough position, which says how rough it is.
    return attempt(false, QUICK_TIMEOUT_MS, 60_000)
  }
}

function browserExactPosition(): Promise<ExactPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new LocationError('unavailable'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude, accuracyM: coords.accuracy }),
      reject,
      { enableHighAccuracy: true, timeout: EXACT_TIMEOUT_MS, maximumAge: EXACT_MAX_AGE_MS },
    )
  })
}

/** Every failure of a location request, as a `LocationError` that says why. */
async function explained<T>(request: Promise<T>): Promise<T> {
  try {
    return await request
  } catch (error) {
    throw error instanceof LocationError ? error : new LocationError(locationFailure(error), failureDetail(error))
  }
}

/** Where the device is, closely enough to centre a map. Quick; may be minutes old. */
export function currentPosition(): Promise<Position> {
  return explained(Capacitor.isNativePlatform() ? nativePosition() : browserPosition())
}

/** Where the device is right now, as exactly as it can tell. Slower than `currentPosition`. */
export function exactPosition(): Promise<ExactPosition> {
  return explained(Capacitor.isNativePlatform() ? nativeExactPosition() : browserExactPosition())
}
