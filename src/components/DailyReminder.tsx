import { useEffect, useMemo, useState } from 'react'
import { todayKey } from '../lib/dates'
import {
  formatReminderMessage,
  missingItemsForDate,
  shouldShowReminder,
} from '../lib/reminder'
import { useApp } from '../state/app'

const DISMISSED_KEY = 'correlator.dismissedReminderDate'
const NOTIFIED_KEY = 'correlator.lastReminderDate'

function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeKey(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* ignore storage failures */
  }
}

function sendBrowserNotification(message: string, today: string): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  if (readKey(NOTIFIED_KEY) === today) return
  writeKey(NOTIFIED_KEY, today)

  const title = 'Correlator reminder'
  const options: NotificationOptions = {
    body: message,
    tag: `correlator-reminder-${today}`,
    icon: `${import.meta.env.BASE_URL}icons/icon-192.png`,
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => reg.showNotification(title, options))
      .catch(() => {
        try {
          new Notification(title, options)
        } catch {
          /* notification blocked */
        }
      })
  } else {
    try {
      new Notification(title, options)
    } catch {
      /* notification blocked */
    }
  }
}

export function DailyReminder({ onTrack }: { onTrack: () => void }) {
  const { items, grouped, settings } = useApp()
  const [now, setNow] = useState(() => new Date())
  const [dismissedDate, setDismissedDate] = useState<string | null>(() => readKey(DISMISSED_KEY))

  useEffect(() => {
    const tick = () => setNow(new Date())
    const id = window.setInterval(tick, 30_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const today = todayKey()
  const missing = useMemo(() => missingItemsForDate(items, grouped, today), [items, grouped, today])
  const show = shouldShowReminder({
    enabled: settings.reminderEnabled,
    reminderTime: settings.reminderTime,
    now,
    today,
    lastDismissedDate: dismissedDate,
    missingCount: missing.length,
  })
  const message = useMemo(() => formatReminderMessage(missing), [missing])

  useEffect(() => {
    if (!show || !message) return
    sendBrowserNotification(message, today)
  }, [show, message, today])

  if (!show) return null

  const dismiss = () => {
    writeKey(DISMISSED_KEY, today)
    setDismissedDate(today)
  }

  return (
    <div className="banner reminder-banner" role="status" aria-live="polite">
      <span>{message}</span>
      <span className="banner-actions">
        <button type="button" className="btn small primary" onClick={onTrack}>
          Track now
        </button>
        <button type="button" className="btn small ghost" onClick={dismiss}>
          Dismiss
        </button>
      </span>
    </div>
  )
}
