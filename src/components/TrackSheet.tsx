import { useEffect, useRef, useState } from 'react'
import type { Navigate } from '../nav'
import { addDays, formatDayLabel, todayKey } from '../lib/dates'
import { useApp } from '../state/app'
import type { Entry, Item } from '../types'
import { BooleanCard, TimestampCard, ValueCard } from './ItemCards'

const EMPTY: Entry[] = []

/**
 * The central "+" flow: pick an item, then log it for a day (today by default).
 * A native <dialog> gives focus trapping, Esc and backdrop clicks for free; on phones the CSS
 * turns it into a bottom sheet.
 */
export function TrackSheet({ onClose, onNavigate }: { onClose: () => void; onNavigate: Navigate }) {
  const { items, grouped, settings } = useApp()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [date, setDate] = useState(todayKey())
  const [openId, setOpenId] = useState<string | null>(null)
  const today = todayKey()

  useEffect(() => {
    const dialog = dialogRef.current
    // The guard keeps React StrictMode's double effect run from throwing.
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  // Closing through the element restores focus to the "+" button; its `close` event unmounts us.
  const close = () => dialogRef.current?.close()
  const go: Navigate = (page, section) => {
    onNavigate(page, section)
    onClose()
  }

  const manual = items.filter((i) => i.enabled && i.source === 'manual')
  const openItem = manual.find((i) => i.id === openId) ?? null
  const entriesFor = (item: Item) => grouped.get(item.id)?.get(date) ?? EMPTY

  return (
    <dialog
      ref={dialogRef}
      className="modal sheet"
      aria-labelledby="track-sheet-title"
      onClose={onClose}
      // Clicks on the backdrop land on the dialog element itself, not on its content.
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="stack-sm">
        <div className="row modal-header">
          {openItem && (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => setOpenId(null)}
              aria-label="Back to item list"
            >
              ‹ Back
            </button>
          )}
          <h2 id="track-sheet-title" className="grow">
            {openItem ? openItem.name : 'Track'}
          </h2>
          <button type="button" className="btn small ghost" onClick={close}>
            Close
          </button>
        </div>

        {manual.length === 0 ? (
          <div className="stack-sm sheet-empty">
            <p className="muted">
              Nothing to track yet. Create an item, or turn on metrics from Google Health.
            </p>
            <div className="row gap center">
              <button className="btn primary" onClick={() => go('items')}>
                Create an item
              </button>
              <button className="btn" onClick={() => go('settings', 'health')}>
                Connect Google Health
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="date-nav">
              <button
                className="btn icon"
                onClick={() => setDate(addDays(date, -1))}
                aria-label="Previous day"
              >
                ‹
              </button>
              <div className="date-label">
                <strong>{formatDayLabel(date)}</strong>
                <input
                  type="date"
                  value={date}
                  max={today}
                  onChange={(e) =>
                    e.target.value && setDate(e.target.value > today ? today : e.target.value)
                  }
                  aria-label="Pick a date"
                />
              </div>
              <button
                className="btn icon"
                onClick={() => setDate(addDays(date, 1))}
                disabled={date >= today}
                aria-label="Next day"
              >
                ›
              </button>
              {date !== today && (
                <button className="btn small" onClick={() => setDate(today)}>
                  Today
                </button>
              )}
            </div>

            {openItem ? (
              (() => {
                const props = { item: openItem, date, entries: entriesFor(openItem), settings }
                switch (openItem.type) {
                  case 'boolean':
                    return <BooleanCard {...props} />
                  case 'timestamp':
                    return <TimestampCard {...props} />
                  case 'value':
                    return <ValueCard {...props} />
                }
              })()
            ) : (
              <ul className="track-list">
                {manual.map((item) => (
                  <li key={item.id}>
                    <button className="track-item" onClick={() => setOpenId(item.id)}>
                      {item.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </dialog>
  )
}
