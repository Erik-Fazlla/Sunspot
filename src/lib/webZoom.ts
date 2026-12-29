import { Capacitor } from '@capacitor/core'

/**
 * An app does not grow under two fingers like a web page. Maps keep their own
 * zoom. The website keeps the browser's, which some people need for reading.
 */
export function stopPageZoom(): void {
  if (!Capacitor.isNativePlatform()) return
  document.documentElement.classList.add('is-app')
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover')
}
