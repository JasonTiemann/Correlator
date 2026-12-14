import { applyUpdate, usePwa } from '../lib/pwa'

/**
 * Floating notices for connectivity and app updates. Shown on every screen;
 * `aboveNav` lifts them clear of the bottom tab bar when it is visible.
 */
export function PwaNotices({ aboveNav = false }: { aboveNav?: boolean }) {
  const { online, updateReady } = usePwa()
  if (online && !updateReady) return null

  return (
    <div className={`pwa-notices ${aboveNav ? 'above-nav' : ''}`} role="status" aria-live="polite">
      {!online && (
        <div className="pwa-notice offline">
          You’re offline. Changes can’t be saved to Google Sheets until you reconnect.
        </div>
      )}
      {updateReady && (
        <div className="pwa-notice update">
          <span>A new version of Correlator is ready.</span>
          <button className="btn small primary" onClick={applyUpdate}>
            Update
          </button>
        </div>
      )}
    </div>
  )
}
