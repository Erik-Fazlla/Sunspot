// The way to the home-screen widget, which is Android code: SunWidget.java.

import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { WidgetPlan } from './widgetPlan'

interface SunWidgetPlugin {
  save(options: { plan: string }): Promise<void>
  addListener(event: 'tap', run: (tap: { tab: string }) => void): Promise<PluginListenerHandle>
}

const SunWidget = registerPlugin<SunWidgetPlugin>('SunWidget')

/** A website has no widget. */
export const hasWidget = () => Capacitor.isPluginAvailable('SunWidget')

export const saveWidgetPlan = (plan: WidgetPlan) => SunWidget.save({ plan: JSON.stringify(plan) })

/** Runs when the user taps the widget, also when that is what opened the app. */
export function onWidgetTap(run: (tab: 'here' | 'saved') => void): () => void {
  if (!hasWidget()) return () => {}
  const listener = SunWidget.addListener('tap', ({ tab }) => run(tab === 'here' ? 'here' : 'saved'))
  return () => void listener.then((handle) => handle.remove())
}
