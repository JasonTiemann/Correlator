import { useSyncExternalStore } from 'react'

/** Chrome/Edge/Android fire this before offering to install the app. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export interface PwaState {
  /** A newer version of the app has been downloaded and is waiting to take over. */
  updateReady: boolean
  /** The browser offered an install prompt we can trigger. */
  canInstall: boolean
  /** Running as an installed app (standalone window). */
  installed: boolean
  /** iOS Safari: no install prompt exists, the user must use Share → Add to Home Screen. */
  needsIosInstructions: boolean
  online: boolean
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  // iPadOS reports itself as a Mac with a touch screen.
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

let state: PwaState = {
  updateReady: false,
  canInstall: false,
  installed: typeof window !== 'undefined' ? isStandalone() : false,
  needsIosInstructions: typeof window !== 'undefined' ? isIos() && !isStandalone() : false,
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
}

const listeners = new Set<() => void>()
let installEvent: BeforeInstallPromptEvent | null = null
let waitingWorker: ServiceWorker | null = null

function set(patch: Partial<PwaState>) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function usePwa(): PwaState {
  return useSyncExternalStore(subscribe, () => state)
}

/** Shows the browser's install dialog (if available). */
export async function promptInstall(): Promise<void> {
  const ev = installEvent
  if (!ev) return
  installEvent = null
  set({ canInstall: false })
  await ev.prompt()
  const { outcome } = await ev.userChoice
  if (outcome === 'accepted') set({ installed: true })
}

let updateRequested = false
let reloading = false

/** Activates the waiting service worker and reloads onto the new version. */
export function applyUpdate(): void {
  updateRequested = true
  if (waitingWorker) waitingWorker.postMessage({ type: 'SKIP_WAITING' })
  else window.location.reload()
}

/**
 * Sets up install/online listeners and, in production builds, registers the
 * service worker. The worker is skipped in `vite dev` so hot reload keeps
 * working; test the PWA with `npm run build && npm run preview`.
 */
export function initPwa(): void {
  window.addEventListener('online', () => set({ online: true }))
  window.addEventListener('offline', () => set({ online: false }))

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    installEvent = e as BeforeInstallPromptEvent
    set({ canInstall: true })
  })
  window.addEventListener('appinstalled', () => {
    installEvent = null
    set({ canInstall: false, installed: true, needsIosInstructions: false })
  })
  window.matchMedia('(display-mode: standalone)').addEventListener('change', (e) => {
    set({ installed: e.matches })
  })

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return

  const trackWaiting = (worker: ServiceWorker | null) => {
    if (!worker) return
    waitingWorker = worker
    set({ updateReady: true })
  }

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((reg) => {
        // An update may already be downloaded from a previous visit.
        if (reg.waiting && navigator.serviceWorker.controller) trackWaiting(reg.waiting)

        reg.addEventListener('updatefound', () => {
          const incoming = reg.installing
          incoming?.addEventListener('statechange', () => {
            // "installed" with an existing controller means this is an update, not a first install.
            if (incoming.state === 'installed' && navigator.serviceWorker.controller) {
              trackWaiting(incoming)
            }
          })
        })

        const check = () => void reg.update().catch(() => undefined)
        setInterval(check, 60 * 60 * 1000)
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check()
        })
      })
      .catch((err) => console.warn('Service worker registration failed', err))
  })

  // Reload once the new worker has taken control, but only if the user asked for the
  // update. (A first install also fires `controllerchange` via clients.claim(); that
  // must not reload the page unprompted.)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateRequested || reloading) return
    reloading = true
    window.location.reload()
  })
}
