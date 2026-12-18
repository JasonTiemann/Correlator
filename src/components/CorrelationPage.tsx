import { useMemo, useState } from 'react'
import { formatNumber } from '../lib/aggregate'
import {
  computeCorrelations,
  correlationPairKey,
  MIN_CORRELATION_DAYS,
  type CorrelationResult,
} from '../lib/correlation'
import type { Navigate } from '../nav'
import { useApp } from '../state/app'
import { CorrelationGraph } from './CorrelationGraph'

const MIN_ITEMS = 2

type Filter = 'all' | 'causal' | 'same-day'
type ViewMode = 'list' | 'graph'

function formatPValue(p: number): string {
  if (p < 0.001) return '< 0.001'
  return p.toFixed(3)
}

function describeLink(c: CorrelationResult): string {
  const dir = c.r > 0 ? 'higher' : 'lower'
  if (c.isCausal) {
    const when = c.lagDays === 1 ? '1 day later' : `${c.lagDays} days later`
    return `Higher ${c.cause.label} tends to be followed ${when} by ${dir} ${c.effect.label}.`
  }
  return c.r > 0
    ? `${c.cause.label} and ${c.effect.label} tend to rise and fall together on the same day.`
    : `${c.cause.label} and ${c.effect.label} tend to move in opposite directions on the same day.`
}

function strengthLabel(s: CorrelationResult['strength']): string {
  switch (s) {
    case 'strong':
      return 'Strong'
    case 'moderate':
      return 'Moderate'
    case 'mild':
      return 'Mild'
  }
}

export function CorrelationPage({ onNavigate }: { onNavigate: Navigate }) {
  const { items, entries, settings, saveSettings } = useApp()
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setView] = useState<ViewMode>('list')

  const disallow = (c: CorrelationResult) => {
    const pairKey = correlationPairKey(c.cause.key, c.effect.key)
    if (settings.disallowedCorrelations.some((d) => d.pairKey === pairKey)) return
    void saveSettings({
      ...settings,
      disallowedCorrelations: [
        ...settings.disallowedCorrelations,
        { pairKey, labelA: c.cause.label, labelB: c.effect.label },
      ],
    })
  }

  const results = useMemo(
    () => computeCorrelations(items, entries, settings),
    [items, entries, settings],
  )

  const trackedItems = new Set(entries.map((e) => e.itemId)).size
  const trackedDays = new Set(entries.map((e) => e.date)).size
  const hasItems = items.some((i) => i.enabled)
  const hasBothKinds = results.some((r) => r.isCausal) && results.some((r) => !r.isCausal)

  const visible = results.filter((r) => {
    if (filter === 'causal') return r.isCausal
    if (filter === 'same-day') return !r.isCausal
    return true
  })

  if (results.length === 0) {
    const enoughData = trackedItems >= MIN_ITEMS && trackedDays >= MIN_CORRELATION_DAYS
    return (
      <div className="stack">
        <h2 className="section-title">Correlations</h2>
        <section className="card empty">
          <h3>{enoughData ? 'No strong correlations yet' : 'Not enough data yet'}</h3>
          <p className="muted">
            {enoughData
              ? 'Checked all tracked items and sub-categories across same-day and 1–3 day lags, but no pair has crossed the statistical threshold yet. Keep logging to surface reliable patterns.'
              : 'Keep tracking. Once you have at least 7 days across 2 or more items, Correlator will automatically check for patterns and cause-and-effect links.'}
          </p>
          <dl className="stats progress-stats">
            <div>
              <dt>Items with data</dt>
              <dd>
                {trackedItems} / {MIN_ITEMS}
              </dd>
            </div>
            <div>
              <dt>Days tracked</dt>
              <dd>
                {trackedDays} / {MIN_CORRELATION_DAYS}
              </dd>
            </div>
          </dl>
          {!hasItems && (
            <div className="row gap center">
              <button className="btn primary" onClick={() => onNavigate('items')}>
                Create an item
              </button>
              <button className="btn" onClick={() => onNavigate('settings', 'health')}>
                Connect Google Health
              </button>
            </div>
          )}
        </section>
      </div>
    )
  }

  return (
    <div className="stack">
      <div className="row gap center-v wrap">
        <div className="grow">
          <h2 className="section-title">Correlations</h2>
          <p className="muted small-text">
            {results.length} viable {results.length === 1 ? 'link' : 'links'} found across{' '}
            {trackedItems} items &amp; {trackedDays} days
          </p>
        </div>
        <div className="row gap wrap">
          <div className="segmented" role="group" aria-label="Correlation view">
            <button
              type="button"
              className={view === 'list' ? 'active' : ''}
              onClick={() => setView('list')}
            >
              List
            </button>
            <button
              type="button"
              className={view === 'graph' ? 'active' : ''}
              onClick={() => setView('graph')}
            >
              Graph
            </button>
          </div>
          {hasBothKinds && (
            <div className="segmented" role="group" aria-label="Filter correlations">
              <button
                type="button"
                className={filter === 'all' ? 'active' : ''}
                onClick={() => setFilter('all')}
              >
                All
              </button>
              <button
                type="button"
                className={filter === 'causal' ? 'active' : ''}
                onClick={() => setFilter('causal')}
              >
                Cause → Effect
              </button>
              <button
                type="button"
                className={filter === 'same-day' ? 'active' : ''}
                onClick={() => setFilter('same-day')}
              >
                Same-day
              </button>
            </div>
          )}
        </div>
      </div>

      {view === 'graph' ? (
        <CorrelationGraph
          results={visible}
          onDisallow={disallow}
          onOpenHistory={() => onNavigate('history')}
        />
      ) : (
        <ul className="plain-list stack-sm">
        {visible.map((c) => {
          const pct = Math.round(Math.abs(c.r) * 100)
          const sign = c.r > 0 ? '+' : '−'
          return (
            <li key={c.id} className="card corr-card">
              <div className="row gap center-v corr-meta">
                <span className={`pill ${c.isCausal ? 'causal' : ''}`}>
                  {c.isCausal
                    ? `Cause → Effect · ${c.lagDays === 1 ? '1d lag' : `${c.lagDays}d lag`}`
                    : 'Same-day link'}
                </span>
                <span className={`pill ${c.r > 0 ? 'pos' : 'neg'}`}>
                  {c.r > 0 ? '↗ Positive' : '↘ Negative'} · {strengthLabel(c.strength)} ({sign}
                  {formatNumber(Math.abs(c.r), 2)})
                </span>
              </div>

              <h3 className="corr-title">
                {c.cause.label}
                <span className="corr-arrow" aria-hidden>
                  {c.isCausal ? ' → ' : ' ↔ '}
                </span>
                {c.effect.label}
              </h3>

              <p className="muted small-text corr-desc">{describeLink(c)}</p>

              <div className="corr-meter" aria-hidden>
                <div
                  className={`corr-meter-fill ${c.r > 0 ? 'pos' : 'neg'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>

              <div className="row gap center-v corr-footer">
                <span className="muted small-text corr-stats">
                  r = {sign}
                  {formatNumber(Math.abs(c.r), 2)} · p {formatPValue(c.pValue)} · {c.sampleSize}{' '}
                  days
                </span>
                <div className="row gap">
                  <button
                    className="btn small ghost"
                    onClick={() => disallow(c)}
                    aria-label={`Disallow correlation between ${c.cause.label} and ${c.effect.label}`}
                  >
                    Disallow
                  </button>
                  <button className="btn small ghost" onClick={() => onNavigate('history')}>
                    History
                  </button>
                </div>
              </div>
            </li>
          )
        })}
        </ul>
      )}
    </div>
  )
}
