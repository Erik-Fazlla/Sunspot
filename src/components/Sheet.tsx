import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

interface Props {
  busy: boolean
  /** Always in view, also when the sheet is down. */
  header: ReactNode
  children: ReactNode
  /** How many pixels of what lies behind are covered, up to the half-way stop. */
  onCovered: (pixels: number) => void
}

type Stop = 'down' | 'half' | 'up'

/** How much of the screen the sheet takes at the half-way stop. */
const HALF = 0.5
/** A flick carries on for this long, in milliseconds. */
const GLIDE_MS = 180

/** A list over a map: drag it down to see the map, up to see more of the list. */
export function Sheet({ busy, header, children, onCovered }: Props) {
  const sheet = useRef<HTMLElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [stop, setStop] = useState<Stop>('half')
  const report = useRef(onCovered)
  /** How far each stop pushes the sheet down, in pixels. */
  const stops = useRef<Record<Stop, number>>({ up: 0, half: 0, down: 0 })
  const current = useRef<Stop>(stop)
  useEffect(() => {
    report.current = onCovered
  })

  useLayoutEffect(() => {
    current.current = stop
    const place = () => {
      const height = sheet.current!.offsetHeight
      const screen = sheet.current!.parentElement!.offsetHeight
      const down = Math.max(0, height - head.current!.offsetHeight)
      stops.current = { up: 0, half: Math.min(down, Math.max(0, height - screen * HALF)), down }
      const offset = stops.current[stop]
      sheet.current!.style.transform = `translateY(${offset}px)`
      // The part below the screen's edge must still be reachable by scrolling.
      body.current!.style.paddingBottom = `${offset + 16}px`
      report.current(height - Math.max(offset, stops.current.half))
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(sheet.current!)
    observer.observe(head.current!)
    return () => observer.disconnect()
  }, [stop])

  useEffect(() => {
    const element = sheet.current!
    let start: { x: number; y: number; offset: number; onHead: boolean } | null = null
    let dragging = false
    let last = { y: 0, at: 0, speed: 0 }

    const onStart = (event: TouchEvent) => {
      const { clientX: x, clientY: y } = event.touches[0]
      start =
        event.touches.length === 1
          ? { x, y, offset: stops.current[current.current], onHead: head.current!.contains(event.target as Node) }
          : null
      dragging = false
      last = { y, at: event.timeStamp, speed: 0 }
    }
    const onMove = (event: TouchEvent) => {
      if (!start) return
      const { clientX: x, clientY: y } = event.touches[0]
      const moved = y - start.y
      if (!dragging) {
        // The list scrolls as usual; pulling it down from its top moves the sheet.
        const pullsList = moved > 0 && body.current!.scrollTop <= 0
        if (Math.abs(moved) <= Math.abs(x - start.x) || !(start.onHead || pullsList) || !event.cancelable) {
          start = null
          return
        }
        dragging = true
        element.classList.add('is-dragged')
      }
      event.preventDefault()
      const passed = event.timeStamp - last.at
      if (passed > 0) last = { y, at: event.timeStamp, speed: (y - last.y) / passed }
      const offset = Math.min(stops.current.down, Math.max(0, start.offset + moved))
      element.style.transform = `translateY(${offset}px)`
    }
    const onEnd = (event: TouchEvent) => {
      if (!start || !dragging) return
      element.classList.remove('is-dragged')
      const speed = event.timeStamp - last.at > 100 ? 0 : last.speed
      const target = start.offset + last.y - start.y + speed * GLIDE_MS
      const distance = (to: Stop) => Math.abs(stops.current[to] - target)
      const next = (['down', 'half', 'up'] as const).reduce((best, to) => (distance(to) < distance(best) ? to : best))
      // The same stop again changes no state, so it is put back here.
      element.style.transform = `translateY(${stops.current[next]}px)`
      setStop(next)
      start = null
      dragging = false
    }
    element.addEventListener('touchstart', onStart, { passive: true })
    element.addEventListener('touchmove', onMove, { passive: false })
    element.addEventListener('touchend', onEnd)
    element.addEventListener('touchcancel', onEnd)
    return () => {
      element.removeEventListener('touchstart', onStart)
      element.removeEventListener('touchmove', onMove)
      element.removeEventListener('touchend', onEnd)
      element.removeEventListener('touchcancel', onEnd)
    }
  }, [])

  return (
    <section ref={sheet} className="sheet" aria-busy={busy}>
      <div ref={head} className="sheet__head">
        <button
          type="button"
          className="sheet__handle"
          aria-expanded={stop !== 'down'}
          aria-label={stop === 'down' ? 'Show the list' : 'Slide the list down'}
          onClick={() => setStop(stop === 'half' ? 'down' : 'half')}
        />
        {header}
      </div>
      <div ref={body} className="sheet__body" inert={stop === 'down'}>
        {children}
      </div>
    </section>
  )
}
