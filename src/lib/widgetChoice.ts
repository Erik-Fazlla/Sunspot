// Which saved places the home-screen widget shows, and in what order. The choice
// is a list of place keys; an empty one means the newest saved places.

import type { Favourite } from './favourites'
import { placeKey } from './savedAnswers'
import { WIDGET_PLACES } from './widgetPlan'

export const WIDGET_CHOICE_KEY = 'sunspot:widget-places'

export function parseChoice(stored: string): string[] | null {
  try {
    const data: unknown = JSON.parse(stored)
    return Array.isArray(data) ? data.filter((key): key is string => typeof key === 'string') : null
  } catch {
    return null
  }
}

/** The chosen places that are still saved, in the order they were chosen. */
export const chosenPlaces = (favourites: Favourite[], choice: string[]): Favourite[] =>
  choice.flatMap((key) => favourites.find((favourite) => placeKey(favourite) === key) ?? []).slice(0, WIDGET_PLACES)

/** What the widget gets. */
export function widgetPlaces(favourites: Favourite[], choice: string[]): Favourite[] {
  const chosen = chosenPlaces(favourites, choice)
  return chosen.length > 0 ? chosen : favourites.slice(0, WIDGET_PLACES)
}

/** The choice after a tap: a chosen place goes, another one comes last while there is room. */
export function toggleChoice(favourites: Favourite[], choice: string[], place: Favourite): string[] {
  const keys = chosenPlaces(favourites, choice).map(placeKey)
  const key = placeKey(place)
  if (keys.includes(key)) return keys.filter((other) => other !== key)
  return keys.length < WIDGET_PLACES ? [...keys, key] : keys
}
