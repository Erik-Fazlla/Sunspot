import { useCallback, useEffect, useRef, useState } from 'react'
import type { Position } from 'geojson'
import { openGround } from '../lib/here'
import { exactPosition, LOCATION_MESSAGES, LocationError } from '../lib/location'
import { buildingsAround } from '../lib/nearbyBuildings'
import type { Building } from '../lib/shadow'
import { writeLastPosition } from '../lib/startPlace'

export interface Spot {
  /** Where the answer is for, [lon, lat]. */
  point: Position
  buildings: Building[]
  /** Radius the phone is fairly sure of; null for a spot the user marked. */
  accuracyM: number | null
  /** The position was inside a building and has been moved to the street beside it. */
  movedOutside: boolean
}

export type SpotState =
  | { status: 'idle' }
  | { status: 'locating' }
  | { status: 'reading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; spot: Spot }

const NO_MAP = 'The buildings around you could not be loaded, so shade is unknown. Check the connection and try again.'

const locationMessage = (error: unknown) => {
  if (!(error instanceof LocationError)) return LOCATION_MESSAGES.unavailable
  if (error.reason === 'denied') return 'Sunspot is not allowed to see your location. Allow it in the phone’s settings, or mark your spot on the map.'
  if (error.reason === 'switched-off') return 'Location is switched off on this phone. Turn it on, or mark your spot on the map.'
  return 'Your location could not be found. Try again in the open, or mark your spot on the map.'
}

/** The spot the user stands on, with the buildings that could shade it. */
export function useSpot() {
  const [state, setState] = useState<SpotState>({ status: 'idle' })
  // Only the newest request may answer: a slow older one must not overwrite it.
  const latest = useRef(0)
  useEffect(
    () => () => {
      latest.current++
    },
    [],
  )

  const read = useCallback(async (request: number, lat: number, lon: number, accuracyM: number | null) => {
    setState({ status: 'reading' })
    try {
      const buildings = await buildingsAround(lat, lon)
      if (request !== latest.current) return
      const { point, moved } = openGround([lon, lat], buildings)
      setState({ status: 'ready', spot: { point, buildings, accuracyM, movedOutside: moved } })
    } catch (error) {
      console.error('[here]', error)
      if (request === latest.current) setState({ status: 'error', message: NO_MAP })
    }
  }, [])

  const locate = useCallback(async () => {
    const request = ++latest.current
    setState({ status: 'locating' })
    try {
      const { lat, lon, accuracyM } = await exactPosition()
      if (request !== latest.current) return
      writeLastPosition({ lat, lon })
      await read(request, lat, lon, accuracyM)
    } catch (error) {
      if (request === latest.current) setState({ status: 'error', message: locationMessage(error) })
    }
  }, [read])

  const mark = useCallback((lat: number, lon: number) => void read(++latest.current, lat, lon, null), [read])

  return { state, locate, mark }
}
