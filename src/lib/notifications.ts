// Alerts on the phone. They are handed to Android days ahead, which shows them
// with the app closed; nothing runs in the background and nothing is sent.

import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import type { SunAlert } from './sunAlerts'

const CHANNEL = 'sun'

/** A website cannot show anything once it is closed, so alerts exist in the app only. */
export const canAlert = () => Capacitor.isNativePlatform()

export const mayAlert = async () => (await LocalNotifications.checkPermissions()).display === 'granted'

/** Asks the user when Android has not asked before; afterwards only its settings can change the answer. */
export const askToAlert = async () => (await LocalNotifications.requestPermissions()).display === 'granted'

async function replace(alerts: SunAlert[]): Promise<void> {
  const { notifications } = await LocalNotifications.getPending()
  if (notifications.length > 0) {
    await LocalNotifications.cancel({ notifications: notifications.map(({ id }) => ({ id })) })
  }
  if (alerts.length === 0) return
  await LocalNotifications.createChannel({ id: CHANNEL, name: 'Sun at your saved places', importance: 3 })
  await LocalNotifications.schedule({
    notifications: alerts.map(({ id, at, title, lines }) => ({
      id,
      title,
      body: lines.join(' · '),
      largeBody: lines.join('\n'),
      channelId: CHANNEL,
      // Exact alarms need a separate permission in Android's settings; a few minutes late is fine here.
      isExactNotification: false,
      schedule: { at, allowWhileIdle: true },
    })),
  })
}

let queue: Promise<unknown> = Promise.resolve()

/** Make these the only alerts that are waiting. One at a time, so two plans never mix. */
export function setAlerts(alerts: SunAlert[]): Promise<void> {
  const next = queue.then(() => replace(alerts))
  queue = next.catch(() => {})
  return next
}

/** Runs when the user taps an alert, also when that is what opened the app. */
export function onAlertTap(run: () => void): () => void {
  if (!canAlert()) return () => {}
  const listener = LocalNotifications.addListener('localNotificationActionPerformed', run)
  return () => void listener.then((handle) => handle.remove())
}
