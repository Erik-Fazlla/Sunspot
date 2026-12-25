import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core'

/**
 * Keep the phone's own icons readable: the clock and battery over whatever the
 * app shows at the top, and the navigation buttons over the tabs, which are
 * always white.
 */
export function setBarsOver(top: 'light' | 'dark'): void {
  if (!Capacitor.isNativePlatform()) return
  const style = top === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light
  Promise.all([
    SystemBars.setStyle({ style, bar: SystemBarType.StatusBar }),
    SystemBars.setStyle({ style: SystemBarsStyle.Light, bar: SystemBarType.NavigationBar }),
  ]).catch((error: unknown) => console.warn('[bars]', error))
}
