import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Position } from 'geojson'
import { AddPlace } from './components/AddPlace'
import { BasemapControl, LayerToggles } from './components/LayerToggles'
import { HereScreen } from './components/HereScreen'
import { NearbyScreen } from './components/NearbyScreen'
import { PlacePage } from './components/PlacePage'
import { PhotoButton } from './components/PhotoButton'
import { MapView, type Basemap, type LngLat } from './components/MapView'
import { ResultCard } from './components/ResultCard'
import { SearchBox } from './components/SearchBox'
import { StartPicker } from './components/StartPicker'
import { SunArc } from './components/SunArc'
import { TimeControls } from './components/TimeControls'
import { TimeSlider } from './components/TimeSlider'
import { WeatherPanel } from './components/WeatherPanel'
import { SavedPlaces } from './components/SavedPlaces'
import { SavedScreen } from './components/SavedScreen'
import { useFavourites } from './hooks/useFavourites'
import { useForecast, useTimezone } from './hooks/useForecast'
import { useSpot } from './hooks/useSpot'
import { useSurroundings } from './hooks/useSurroundings'
import { useOnline } from './hooks/useOnline'
import { useSunAlerts } from './hooks/useSunAlerts'
import { useSunWidget } from './hooks/useSunWidget'
import { useStoredBoolean, useStoredChoice, useStoredList, useStoredNumber } from './hooks/useStoredBoolean'
import {
  DEFAULT_DATE_OFFSET_DAYS,
  DEFAULT_END_MIN,
  DEFAULT_START_MIN,
  DEFAULT_TIMEZONE,
  FALLBACK_PLACE,
  FORECAST_DAYS,
  PLAY_INTERVAL_MS,
  STEP_MINUTES,
} from './lib/constants'
import { analyzePoint } from './lib/analysis'
import { placeKey, savedMoment } from './lib/savedAnswers'
import { onAlertTap } from './lib/notifications'
import { onWidgetTap } from './lib/sunWidget'
import { parseChoice, WIDGET_CHOICE_KEY, widgetPlaces } from './lib/widgetChoice'
import { storeKey } from './lib/offlineArea'
import { clampImageryOpacity, IMAGERY_DEFAULT_OPACITY } from './lib/imagery'
import { currentPosition, LOCATION_MESSAGES, LocationError } from './lib/location'
import {
  forgetPlaceOffline,
  mapFilesFor,
  readSavedPlaces,
  SAVED_FORECAST_DAYS,
  savedPlaceId,
  savePlaceOffline,
  withSavedPlace,
  writeSavedPlaces,
  type SavedPlace,
} from './lib/savedPlaces'
import {
  isStartPlace,
  readLastPosition,
  readStartChoice,
  startChoiceLabel,
  writeLastPosition,
  writeStartChoice,
  type StartChoice,
} from './lib/startPlace'
import { setBarsOver } from './lib/systemBars'
import { hourSunFactor } from './lib/sunFactor'
import type { Place } from './lib/geocode'
import type { Favourite } from './lib/favourites'
import { isSamePlace, type PlaceView } from './lib/places'
import type { Building } from './lib/shadow'
import { addDays, diffDays, formatDateLabel, formatMinutes, todayInTz, zonedToUtc } from './lib/time'

type GeoState = { status: 'idle' } | { status: 'locating' } | { status: 'error'; message: string }

type Tab = 'nearby' | 'here' | 'saved'
/** The big map lies over a tab: to mark a spot, to add a place, or as the planner opened from Saved. */
type Over = 'marking' | 'adding' | 'planner' | null

export default function App() {
  const [tab, setTab] = useState<Tab>('nearby')
  const [over, setOver] = useState<Over>(null)
  // One place in full, over whichever tab it was opened from.
  const [view, setView] = useState<PlaceView | null>(null)
  const inFront = (which: Tab) => tab === which && over === null && view === null
  // The 3D map is costly to start, so it waits until it is first asked for.
  const [mapStarted, setMapStarted] = useState(false)
  const { state: spotState, locate: locateSpot, mark: markSpot } = useSpot()
  const me = spotState.status === 'ready' ? spotState.spot.point : null
  const { around, failed: aroundFailed, retry: retryAround } = useSurroundings(me)
  // Set while the user shows on the map where they stand: the next tap is the
  // answer. It holds the moment they began, so the map shows the shade of now.
  const [marking, setMarking] = useState<Date | null>(null)
  // The same while the user chooses a place of their own; at night, the coming midday.
  const [adding, setAdding] = useState<Date | null>(null)
  /** The saved place whose spot is chosen again. */
  const [moving, setMoving] = useState<Favourite | null>(null)
  const choosing = marking ?? adding

  // Once the user has let the app find them, it does so by itself on opening.
  useEffect(() => {
    if (readLastPosition()) void locateSpot()
  }, [locateSpot])

  useEffect(() => {
    if (over !== null) setBarsOver('light')
  }, [over])
  const tone = view?.found.answer.state ?? null
  useEffect(() => {
    if (tone) setBarsOver(tone === 'sun' ? 'light' : 'dark')
  }, [tone])

  // Where the map opens: the user's own choice, asked for on the first visit.
  const [start, setStart] = useState<StartChoice | null>(readStartChoice)
  const [askStart, setAskStart] = useState(false)
  const [place, setPlace] = useState<Place>(() => {
    if (start?.mode === 'place') return start.place
    // "Where I am": open where the user was last found; the lookup then moves the map.
    const last = start?.mode === 'gps' ? readLastPosition() : null
    return last ? { ...last, label: 'My location' } : FALLBACK_PLACE
  })
  const [geo, setGeo] = useState<GeoState>({ status: 'idle' })
  // null means "the default date": tomorrow, wherever the selected place is.
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const [startMin, setStartMin] = useState(DEFAULT_START_MIN)
  const [endMin, setEndMin] = useState(DEFAULT_END_MIN)
  const [sliderMin, setSliderMin] = useState(DEFAULT_START_MIN)
  const [playing, setPlaying] = useState(false)
  const [point, setPoint] = useState<LngLat | null>(null)
  // Places kept on the device for use without a connection.
  const [saved, setSaved] = useState<SavedPlace[]>(readSavedPlaces)
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  // The middle of the map, which the user may have dragged away from `place`.
  const [viewCentre, setViewCentre] = useState<LngLat | null>(null)
  const online = useOnline()
  // An area being saved already counts, so that nothing removes files it relies on.
  const [pendingArea, setPendingArea] = useState<SavedPlace | null>(null)
  const plannerAreas = useMemo(() => (pendingArea ? [...saved, pendingArea] : saved), [saved, pendingArea])
  const favourites = useFavourites(plannerAreas)
  const alerts = useSunAlerts(favourites.favourites, online)
  const [widgetChoice, setWidgetChoice] = useStoredList(WIDGET_CHOICE_KEY, parseChoice)
  const onWidget = useMemo(() => widgetPlaces(favourites.favourites, widgetChoice), [favourites.favourites, widgetChoice])
  useSunWidget(onWidget, online)
  const [buildings, setBuildings] = useState<Building[]>([])
  const [panelOpen, setPanelOpen] = useState(() => !window.matchMedia('(max-width: 720px)').matches)
  const [showSunHours, setShowSunHours] = useStoredBoolean('sunspot:sun-hours', false)
  const [showTerrain, setShowTerrain] = useStoredBoolean('sunspot:terrain', false)
  const [showSunDirection, setShowSunDirection] = useStoredBoolean('sunspot:sun-direction', true)
  const [basemap, setBasemap] = useStoredChoice<Basemap>('sunspot:basemap', 'map', ['map', 'satellite'])
  const [storedOpacity, setImageryOpacity] = useStoredNumber('sunspot:imagery-opacity', IMAGERY_DEFAULT_OPACITY)
  const imageryOpacity = clampImageryOpacity(storedOpacity)

  // Weather and timezone follow the clicked point when there is one.
  const target = point ?? place
  const lookedUpTimezone = useTimezone(target.lat, target.lon, point ? undefined : place.timezone)
  const timezone = lookedUpTimezone ?? place.timezone ?? DEFAULT_TIMEZONE
  const today = todayInTz(timezone)
  const lastForecastDate = addDays(today, FORECAST_DAYS - 1)
  const date = pickedDate ?? addDays(today, DEFAULT_DATE_OFFSET_DAYS)
  const forecastOffset = diffDays(today, date)
  const inForecastRange = forecastOffset >= 0 && forecastOffset < FORECAST_DAYS
  const forecast = useForecast(target.lat, target.lon, date, inForecastRange)

  const locate = useCallback(() => {
    setGeo({ status: 'locating' })
    currentPosition().then(
      ({ lat, lon }) => {
        setPlace({ lat, lon, label: 'My location' })
        writeLastPosition({ lat, lon })
        setGeo({ status: 'idle' })
      },
      (error: unknown) => {
        const message = error instanceof LocationError ? error.message : LOCATION_MESSAGES.unavailable
        // The device's own wording tells a timeout from a missing service.
        const detail = error instanceof LocationError && error.reason === 'unavailable' ? error.detail : null
        setGeo({ status: 'error', message: detail ? `${message} (${detail})` : message })
      },
    )
  }, [])

  // Whatever lies over a tab sits on the history, so the phone's back button closes it.
  const layered = useRef(false)
  const pushLayer = () => {
    if (!layered.current) window.history.pushState({ over: true }, '')
    layered.current = true
  }
  const opener = useRef<HTMLElement | null>(null)
  const uncover = useCallback(() => {
    setPlaying(false)
    if (choosing) setPoint(null)
    setMarking(null)
    setAdding(null)
    setMoving(null)
    setOver(null)
    setView(null)
  }, [choosing])
  useEffect(() => {
    const onBack = () => {
      layered.current = false
      uncover()
    }
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [uncover])
  // An alert is about the saved places.
  useEffect(() => {
    const openFromOutside = (next: Tab) => {
      if (layered.current) window.history.back()
      setTab(next)
    }
    const stopAlerts = onAlertTap(() => openFromOutside('saved'))
    const stopWidget = onWidgetTap(openFromOutside)
    return () => {
      stopAlerts()
      stopWidget()
    }
  }, [])
  // Back on the list, screen readers and keyboards go on from the row that was opened.
  useEffect(() => {
    if (view) return
    opener.current?.focus({ preventScroll: true })
    opener.current = null
  }, [view])

  // Coming back to the app after a while usually means standing somewhere else.
  // Someone reading a place's page is not interrupted: it waits until that closes.
  const leftAt = useRef<number | null>(null)
  const stale = useRef(false)
  const showsMe = tab !== 'saved' && over === null && view === null
  useEffect(() => {
    const refresh = () => {
      if (!stale.current || !showsMe || me === null) return
      stale.current = false
      void locateSpot()
    }
    const onChange = () => {
      if (document.hidden) leftAt.current = Date.now()
      else if (leftAt.current !== null && Date.now() - leftAt.current > 60_000) stale.current = true
      if (!document.hidden) refresh()
    }
    refresh()
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [showsMe, me, locateSpot])

  /** Close whatever lies over the tab, from a button in the app. */
  const goBack = () => {
    uncover()
    if (layered.current) window.history.back()
  }
  const goOver = (next: Over) => {
    pushLayer()
    setOver(next)
  }
  const openView = (next: PlaceView) => {
    opener.current = document.activeElement as HTMLElement | null
    pushLayer()
    setView(next)
  }
  const openTab = (next: Tab) => {
    goBack()
    setTab(next)
  }

  // The map only looks for the user when that is what they chose. A fixed
  // start place is already on it, and the first time it asks where to open.
  const openPlanner = () => {
    goOver('planner')
    if (mapStarted) return
    setMapStarted(true)
    if (start === null) setAskStart(true)
    else if (start.mode === 'gps') locate()
  }

  /** Let the user choose a place on the map, starting at a spot when one is given. */
  const startAdding = (spot?: Position) => {
    const known = spot ? { lon: spot[0], lat: spot[1] } : me ? { lon: me[0], lat: me[1] } : readLastPosition()
    const around = known ?? place
    if (known) setPlace({ ...known, label: 'My location' })
    setPoint(spot ? { lon: spot[0], lat: spot[1] } : null)
    setAdding(savedMoment(new Date(), [around.lon, around.lat], Intl.DateTimeFormat().resolvedOptions().timeZone).at)
    setMapStarted(true)
    goOver('adding')
  }

  /** Let the user show where exactly a saved place is. */
  const startMoving = (favourite: Favourite) => {
    setView(null)
    startAdding(favourite.seat)
    setMoving(favourite)
  }

  const startMarking = () => {
    const known =
      spotState.status === 'ready'
        ? { lon: spotState.spot.point[0], lat: spotState.spot.point[1] }
        : readLastPosition()
    if (known) {
      setPlace({ ...known, label: 'My location' })
      setPoint(known)
    }
    setMarking(new Date())
    setMapStarted(true)
    goOver('marking')
  }

  const chooseStart = (choice: StartChoice) => {
    writeStartChoice(choice)
    setStart(choice)
    setAskStart(false)
    if (choice.mode === 'gps') locate()
    else setPlace(choice.place)
  }

  const onViewChange = useCallback((centre: LngLat) => {
    // The map reports after every tile load too; only a real move is news.
    setViewCentre((previous) =>
      previous && Math.abs(previous.lat - centre.lat) < 1e-5 && Math.abs(previous.lon - centre.lon) < 1e-5
        ? previous
        : centre,
    )
  }, [])

  // A save covers what is on the map, which is not always the searched place.
  const saveCentre = viewCentre ?? place
  const saveHere = () => {
    const awayFromPlace =
      Math.abs(saveCentre.lat - place.lat) > 0.006 || Math.abs(saveCentre.lon - place.lon) > 0.008
    const label = awayFromPlace
      ? `${saveCentre.lat.toFixed(4)}, ${saveCentre.lon.toFixed(4)}`
      : place.label === 'My location'
        ? 'My saved spot'
        : place.label
    const dates = Array.from({ length: SAVED_FORECAST_DAYS }, (_, day) => addDays(today, day))
    setSaveError(null)
    setSaving({ done: 0, total: 1 })
    const area = { lat: saveCentre.lat, lon: saveCentre.lon, label, timezone }
    mapFilesFor(area.lat, area.lon)
      .then((files) => {
        setPendingArea({ ...area, id: savedPlaceId(area.lat, area.lon), savedAt: '', bytes: 0, keys: files.map(storeKey) })
        return savePlaceOffline(area, dates, (done, total) => setSaving({ done, total }))
      })
      .then((record) => {
        setSaved((list) => {
          const next = withSavedPlace(list, record)
          writeSavedPlaces(next)
          return next
        })
      })
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : 'unknown error'
        setSaveError(`Could not save this place (${reason}). Check the connection and try again.`)
      })
      .finally(() => {
        setSaving(null)
        setPendingArea(null)
      })
  }

  const removeSaved = (removed: SavedPlace) => {
    const remaining = saved.filter((other) => other.id !== removed.id)
    setSaved(remaining)
    writeSavedPlaces(remaining)
    // Places kept from the Saved tab may share its files.
    void forgetPlaceOffline(removed, [...remaining, ...favourites.keptAreas])
  }

  const openSaved = (target: SavedPlace) => {
    setPoint(null)
    setPlace({ lat: target.lat, lon: target.lon, label: target.label, timezone: target.timezone })
  }

  const windowValid = endMin > startMin
  // Keep a usable window even while the inputs are mid-edit.
  const windowEnd = windowValid ? endMin : Math.min(startMin + STEP_MINUTES, 24 * 60 - 1)

  // The slider always sits on a 5-minute step inside the window.
  const currentMin = Math.min(Math.max(sliderMin, startMin), windowEnd)
  const sunTime = useMemo(() => zonedToUtc(date, currentMin, timezone), [date, currentMin, timezone])

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      setSliderMin((minutes) => {
        const next = Math.max(minutes, startMin) + STEP_MINUTES
        return next > windowEnd ? startMin : next
      })
    }, PLAY_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [playing, startMin, windowEnd])

  // sunFactor per forecast hour: how much direct beam the weather lets through.
  const readyForecast = forecast.status === 'ready' ? forecast.forecast : null
  const hourFactors = useMemo(
    () => readyForecast?.hours.map((hour) => hourSunFactor(hour, target.lat, target.lon, timezone)) ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [readyForecast, timezone],
  )
  const factorAt = useMemo(
    () => (hourFactors ? (minutes: number) => hourFactors[Math.floor(minutes / 60)] ?? 1 : null),
    [hourFactors],
  )
  const currentFactor = factorAt ? factorAt(currentMin) : null

  const analysis = useMemo(
    () =>
      point ? analyzePoint([point.lon, point.lat], buildings, date, startMin, windowEnd, timezone) : null,
    [point, buildings, date, startMin, windowEnd, timezone],
  )

  const isDefaultWhen = pickedDate === null && startMin === DEFAULT_START_MIN && endMin === DEFAULT_END_MIN
  const resetWhen = () => {
    setPickedDate(null)
    setStartMin(DEFAULT_START_MIN)
    setEndMin(DEFAULT_END_MIN)
    setSliderMin(DEFAULT_START_MIN)
  }

  const whenMessage = useMemo(() => {
    if (!windowValid) return 'The end time must be after the start time.'
    if (!inForecastRange) {
      return `The forecast only covers ${formatDateLabel(today)} to ${formatDateLabel(lastForecastDate)}. Shadows still work for any date.`
    }
    return null
  }, [windowValid, inForecastRange, today, lastForecastDate])

  const viewed = view ? favourites.favourites.find((favourite) => isSamePlace(favourite, view.found.place)) : undefined

  return (
    <div className="app">
      <NearbyScreen
        state={spotState}
        around={around}
        failed={aroundFailed}
        retry={retryAround}
        active={inFront('nearby')}
        basemap={basemap}
        onBasemap={setBasemap}
        onLocate={locateSpot}
        onMark={startMarking}
        onOpen={openView}
      />
      <HereScreen
        state={spotState}
        around={around}
        active={inFront('here')}
        basemap={basemap}
        onBasemap={setBasemap}
        onLocate={locateSpot}
        onMark={startMarking}
        onKeep={startAdding}
        onOpen={openView}
      />
      <SavedScreen
        favourites={favourites.favourites}
        me={me}
        active={inFront('saved')}
        offline={favourites.offline}
        onOffline={favourites.setOffline}
        keep={favourites.keep}
        storeError={favourites.storeError}
        alerts={alerts}
        widgetChoice={widgetChoice}
        onWidgetChoice={setWidgetChoice}
        onOpen={openView}
        onRemove={(gone) => favourites.toggle({ place: gone, point: gone.seat })}
        onAdd={() => startAdding()}
        onPlanner={openPlanner}
      />
      {view && (
        <PlacePage
          view={view}
          basemap={basemap}
          onBasemap={setBasemap}
          saved={favourites.isSaved(view.found.place)}
          onSave={() => favourites.toggle(view.found)}
          onMove={viewed && (() => startMoving(viewed))}
          onBack={goBack}
        />
      )}
      <div className={`map-tab${over ? '' : ' is-away'}${choosing ? ' is-marking' : ''}${adding ? ' is-adding' : ''}`}>
      {mapStarted && (
        <MapView
          center={place}
          fromAbove={choosing !== null}
          sunTime={choosing ?? sunTime}
          date={date}
          timezone={timezone}
          windowStartMin={startMin}
          windowEndMin={windowEnd}
          sunStrength={currentFactor}
          basemap={basemap}
          // Untouched while a spot is chosen, so it is easy to recognise.
          imageryOpacity={choosing ? 1 : imageryOpacity}
          showSunDirection={showSunDirection}
          showSunHours={showSunHours}
          showTerrain={showTerrain}
          shadeTimeLabel={formatMinutes(currentMin)}
          point={point}
          onPointSelect={(selected) => {
            if (marking) {
              markSpot(selected.lat, selected.lon)
              goBack()
              return
            }
            setPoint(selected)
            if (!adding) setPanelOpen(true)
          }}
          onBuildingsChange={setBuildings}
          onViewChange={onViewChange}
        />
      )}
      {(adding || marking) && (
        <PhotoButton className="photo-button--choosing" basemap={basemap} onBasemap={setBasemap} />
      )}
      {adding && (
        <AddPlace
          near={viewCentre ?? place}
          point={point}
          moving={moving?.name ?? null}
          onFound={(found, label) => {
            setPlace({ ...found, label })
            setPoint(found)
          }}
          onLocate={locate}
          locating={geo.status === 'locating'}
          locateMessage={geo.status === 'error' ? geo.message : null}
          onSave={(found) => {
            if (moving) {
              const moved = favourites.move(moving, found.place.point, found.point)
              // The widget's choice names places by where they are.
              setWidgetChoice(widgetChoice.map((key) => (key === placeKey(moving) ? placeKey(moved) : key)))
            } else favourites.add(found)
            openTab('saved')
          }}
          onCancel={goBack}
        />
      )}
      {marking && (
        <div className="marking" role="status">
          <strong>Tap where you’re standing</strong>
          <button type="button" onClick={goBack}>
            Cancel
          </button>
        </div>
      )}

      <aside className={`panel${panelOpen ? '' : ' is-collapsed'}`} aria-label="Sunlight planner">
        <header className="panel__head">
          <div className="brand">
            <span className="brand__mark" aria-hidden="true" />
            <div>
              <h1>Sunspot</h1>
              <p title={place.label}>{place.label}</p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn icon-btn--ghost"
            onClick={() => setPanelOpen((open) => !open)}
            aria-expanded={panelOpen}
            aria-controls="panel-body"
            aria-label={panelOpen ? 'Collapse panel' : 'Expand panel'}
          >
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" className="chevron">
              <path d="m5 12.5 5-5 5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </header>

        <div className="panel__pinned">
          <TimeSlider
            startMin={startMin}
            endMin={windowEnd}
            value={currentMin}
            playing={playing}
            onChange={(minutes) => {
              setPlaying(false)
              setSliderMin(minutes)
            }}
            onTogglePlay={() => setPlaying((value) => !value)}
          />
        </div>

        <div className="panel__collapse" id="panel-body">
          <div className="panel__body">
            <section className="section">
              <div className="section__head">
                <h2 className="section__title">Spot check</h2>
                {point && (
                  <small>
                    {point.lat.toFixed(4)}, {point.lon.toFixed(4)}
                  </small>
                )}
              </div>
              <ResultCard
                analysis={analysis}
                forecast={forecast}
                factorAt={factorAt}
                startMin={startMin}
                endMin={windowEnd}
                currentMin={currentMin}
                hasBuildings={buildings.length > 0}
                onClear={() => setPoint(null)}
              />
            </section>

            <section className="section">
              <h2 className="section__title">Where</h2>
              <SearchBox
                near={place}
                onSelect={setPlace}
                onLocate={locate}
                locating={geo.status === 'locating'}
                locateMessage={geo.status === 'error' ? geo.message : null}
              />
              <p className="start-line">
                <span>
                  Opens at <strong>{start ? startChoiceLabel(start) : 'Athens until you choose'}</strong>
                </span>
                {!isStartPlace(start, place) && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() =>
                      chooseStart({
                        mode: 'place',
                        // A found position has no name of its own.
                        place: { ...place, label: place.label === 'My location' ? 'My saved spot' : place.label },
                      })
                    }
                  >
                    Open here instead
                  </button>
                )}
                <button type="button" className="link-btn" onClick={() => setAskStart(true)}>
                  Change
                </button>
              </p>
              <SavedPlaces
                saved={saved}
                centre={saveCentre}
                saving={saving}
                error={saveError}
                online={online}
                onSave={saveHere}
                onOpen={openSaved}
                onRemove={removeSaved}
              />
            </section>

            <section className="section">
              <div className="section__head">
                <h2 className="section__title">When</h2>
                {!isDefaultWhen && (
                  <button type="button" className="link-btn section__action" onClick={resetWhen}>
                    Reset to tomorrow 14:00–15:00
                  </button>
                )}
              </div>
              <TimeControls
                date={date}
                startMin={startMin}
                endMin={windowEnd}
                minDate={today}
                maxDate={lastForecastDate}
                message={whenMessage}
                onDateChange={setPickedDate}
                onWindowChange={(start, end) => {
                  setStartMin(start)
                  setEndMin(end)
                  setSliderMin(start)
                }}
              />
            </section>

            <section className="section">
              <div className="section__head">
                <h2 className="section__title">Sun</h2>
                <small>{formatDateLabel(date)}</small>
              </div>
              <SunArc
                date={date}
                timezone={timezone}
                lat={place.lat}
                lon={place.lon}
                startMin={startMin}
                endMin={windowEnd}
                currentMin={currentMin}
              />
            </section>

            <section className="section">
              <div className="section__head">
                <h2 className="section__title">Weather</h2>
                <small>{point ? 'at the marked spot' : 'at the map location'}</small>
              </div>
              <WeatherPanel state={forecast} currentMin={currentMin} sunFactor={currentFactor} />
            </section>

            <section className="section">
              <h2 className="section__title">Map layers</h2>
              <BasemapControl
                basemap={basemap}
                onBasemapChange={setBasemap}
                imageryOpacity={imageryOpacity}
                onImageryOpacityChange={setImageryOpacity}
              />
              <LayerToggles
                toggles={[
                  {
                    id: 'sun-direction',
                    label: 'Sun path',
                    hint: 'The sun’s path across the sky for this day, and where its light comes from now',
                    checked: showSunDirection,
                    onChange: setShowSunDirection,
                  },
                  {
                    id: 'sun-hours',
                    label: 'Sun hours',
                    hint: 'Colours the ground by how long it is in the sun during your time window',
                    checked: showSunHours,
                    onChange: setShowSunHours,
                  },
                  {
                    id: 'terrain',
                    label: '3D terrain',
                    hint: 'Approximate relief at true scale (coarse 30 m data); shadows assume flat ground',
                    checked: showTerrain,
                    onChange: setShowTerrain,
                  },
                ]}
              />
            </section>

            <footer className="credits">
              Map ©{' '}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                OpenStreetMap
              </a>{' '}
              contributors · tiles by{' '}
              <a href="https://openfreemap.org" target="_blank" rel="noreferrer">
                OpenFreeMap
              </a>{' '}
              · building heights in Greece estimated by{' '}
              <a href="https://eubucco.com" target="_blank" rel="noreferrer">
                EUBUCCO
              </a>{' '}
              (
              <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">
                ODbL
              </a>
              ) · tree heights by{' '}
              <a href="https://registry.opendata.aws/dataforgood-fb-forestsv2/" target="_blank" rel="noreferrer">
                Meta and the World Resources Institute
              </a>{' '}
              (CC BY 4.0) · weather by{' '}
              <a href="https://open-meteo.com" target="_blank" rel="noreferrer">
                Open-Meteo
              </a>{' '}
              · search by{' '}
              <a href="https://photon.komoot.io" target="_blank" rel="noreferrer">
                Photon
              </a>{' '}
              · terrain by{' '}
              <a
                href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md"
                target="_blank"
                rel="noreferrer"
              >
                Mapzen, AWS Terrain Tiles
              </a>{' '}
              · satellite imagery powered by{' '}
              <a href="https://www.esri.com" target="_blank" rel="noreferrer">
                Esri
              </a>{' '}
              (Esri, Maxar, Earthstar Geographics, and the GIS User Community)
            </footer>
          </div>
        </div>
      </aside>

      {askStart && <StartPicker current={start} near={place} onChoose={chooseStart} onClose={() => setAskStart(false)} />}
      </div>

      <nav className="tabs" aria-label="Main">
        <button type="button" aria-current={tab === 'nearby' ? 'page' : undefined} onClick={() => openTab('nearby')}>
          Nearby
        </button>
        <button type="button" aria-current={tab === 'here' ? 'page' : undefined} onClick={() => openTab('here')}>
          Here
        </button>
        <button type="button" aria-current={tab === 'saved' ? 'page' : undefined} onClick={() => openTab('saved')}>
          Saved
        </button>
      </nav>
    </div>
  )
}
