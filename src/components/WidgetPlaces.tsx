import { useId, useState } from 'react'
import type { Favourite } from '../lib/favourites'
import { placeKey } from '../lib/savedAnswers'
import { chosenPlaces, toggleChoice } from '../lib/widgetChoice'
import { WIDGET_PLACES } from '../lib/widgetPlan'

interface Props {
  favourites: Favourite[]
  choice: string[]
  onChoice: (choice: string[]) => void
}

/** The choice of which saved places the home-screen widget shows. */
export function WidgetPlaces({ favourites, choice, onChoice }: Props) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const chosen = chosenPlaces(favourites, choice)
  const keys = chosen.map(placeKey)
  const isFull = keys.length >= WIDGET_PLACES
  return (
    <>
      <button
        type="button"
        className="setting setting--link"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
      >
        <span className="setting__text">
          <strong>Choose what it shows</strong>
          <span>{chosen.length > 0 ? `Now: ${chosen.map(({ name }) => name).join(', ')}` : `Now: the newest first, ${favourites[0].name}`}</span>
        </span>
        <span className="setting__more" aria-hidden="true" />
      </button>
      <div id={listId} className="widget-places" hidden={!open}>
        <p>
          Tap places in the order you want them. A small widget shows only the first; make it taller to see more, up to{' '}
          {WIDGET_PLACES}.
        </p>
        <ul>
          {favourites.map((favourite) => {
            const position = keys.indexOf(placeKey(favourite)) + 1
            return (
              <li key={placeKey(favourite)}>
                <button
                  type="button"
                  aria-pressed={position > 0}
                  disabled={isFull && position === 0}
                  onClick={() => onChoice(toggleChoice(favourites, choice, favourite))}
                >
                  <span className="widget-places__number">{position || ''}</span>
                  {favourite.name}
                </button>
              </li>
            )
          })}
        </ul>
        {chosen.length > 0 && (
          <button type="button" className="widget-places__reset" onClick={() => onChoice([])}>
            Back to newest first
          </button>
        )}
      </div>
    </>
  )
}
