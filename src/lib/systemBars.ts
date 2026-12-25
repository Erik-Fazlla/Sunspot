import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'

/** Keep the phone's clock and battery icons readable over what the app shows behind them. */
export function setBarsOver(background: 'light' | 'dark'): void {
  if (!Capacitor.isNativePlatform()) return
  const style = background === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light
  SystemBars.setStyle({ style }).catch((error: unknown) => console.warn('[bars]', error))
}
