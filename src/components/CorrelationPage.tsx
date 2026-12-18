import { useMemo, useState } from 'react'
import {
  computeCorrelationMatrix,
  computeCorrelations,
  findingLabels,
  findingPairKey,
  isLinkFinding,
  MIN_CORRELATION_DAYS,
  type CorrelationResult,
} from '../lib/correlation'
import type { Navigate } from '../nav'
import { useApp } from '../state/app'
import { CorrelationGraph } from './CorrelationGraph'
import { CorrelationMatrix } from './CorrelationMatrix'
import { FindingCard } from './FindingCard'

const MIN_ITEMS = 2

type Filter = 'all' | 'causal' | 'same-day' | 'groups'
type ViewMode = 'list' | 'graph' | 'matrix'
const VIEW_LABELS: Record<ViewMode, string> = { list: 'List', graph: 'Graph', matrix: 'Matrix' }

const FILTER_LABELS: Record<Filter, string> = {
  all: 'All',
  causal: 'Cause → Effect',
  'same-day': 'Same-day',
  groups: 'Together',
}

function matchesFilter(f: CorrelationResult, filter: Filter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'causal':
      return f.kind === 'trigger' || (f.kind === 'pair' && f.isCausal)
    case 'same-day':
      return f.kind === 'pair' && !f.isCausal
    case 'groups':
      return f.kind === 'group'
  }
}

export function CorrelationPage({ onNavigate }: { onNavigate: Navigate }) {
  const { items, entries, settings, saveSettings } = useApp()
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setView] = useState<ViewMode>('list')

  const disallow = (f: CorrelationResult) => {
    const pairKey = findingPairKey(f)
    if (settings.disallowedCorrelations.some((d) => d.pairKey === pairKey)) return
    const [labelA, labelB] = findingLabels(f)
    void saveSettings({
      ...settings,
      disallowedCorrelations: [...settings.disallowedCorrelations, { pairKey, labelA, labelB }],
    })
  }

  const results = useMemo(
    () => computeCorrelations(items, entries, settings),
    [items, entries, settings],
  )

  // Only computed while the matrix is showing.
  const matrix = useMemo(
    () => (view === 'matrix' ? computeCorrelationMatrix(items, entries, settings) : null),
    [view, items, entries, settings],
  )

  const trackedItems = new Set(entries.map((e) => e.itemId)).size
  const trackedDays = new Set(entries.map((e) => e.date)).size
  const hasItems = items.some((i) => i.enabled)
  const filters = (['causal', 'same-day', 'groups'] as const).filter((f) =>
    results.some((r) => matchesFilter(r, f)),
  )
  const activeFilter: Filter = filter === 'all' || filters.includes(filter) ? filter : 'all'
  const visible = results.filter((r) => matchesFilter(r, activeFilter))
  const visibleLinks = visible.filter(isLinkFinding)
  const hiddenGroups = visible.length - visibleLinks.length

  if (results.length === 0) {
    const enoughData = trackedItems >= MIN_ITEMS && trackedDays >= MIN_CORRELATION_DAYS
    return (
      <div className="stack">
        <h2 className="section-title">Correlations</h2>
        <section className="card empty">
          <h3>{enoughData ? 'No reliable correlations yet' : 'Not enough data yet'}</h3>
          <p className="muted">
            {enoughData
              ? 'Checked every tracked item, sub-category and time of day for same-day links, 1–3 day lags, events within a few hours of each other and pairs that matter together. Nothing has passed the statistical checks yet; keep logging to surface reliable patterns.'
              : `Keep tracking. Once you have at least ${MIN_CORRELATION_DAYS} days across 2 or more items, Correlator will automatically check for patterns and cause-and-effect links.`}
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
            {results.length} {results.length === 1 ? 'finding' : 'findings'} across {trackedItems}{' '}
            items &amp; {trackedDays} days
          </p>
        </div>
        <div className="row gap wrap">
          <div className="segmented" role="group" aria-label="Correlation view">
            {(['list', 'graph', 'matrix'] as const).map((v) => (
              <button
                key={v}
                type="button"
                className={view === v ? 'active' : ''}
                onClick={() => setView(v)}
              >
                {VIEW_LABELS[v]}
              </button>
            ))}
          </div>
          {view !== 'matrix' && filters.length > 1 && (
            <div className="segmented" role="group" aria-label="Filter correlations">
              {(['all', ...filters] as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={activeFilter === f ? 'active' : ''}
                  onClick={() => setFilter(f)}
                >
                  {FILTER_LABELS[f]}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {view === 'matrix' ? (
        matrix ? (
          <CorrelationMatrix
            matrix={matrix}
            results={results}
            unitSystem={settings.unitSystem}
            onDisallow={disallow}
            onOpenHistory={() => onNavigate('history')}
          />
        ) : (
          <section className="card empty">
            <p className="muted">Not enough overlapping days between two items to compare yet.</p>
          </section>
        )
      ) : view === 'graph' ? (
        <>
          <CorrelationGraph
            results={visibleLinks}
            unitSystem={settings.unitSystem}
            onDisallow={disallow}
            onOpenHistory={() => onNavigate('history')}
          />
          {hiddenGroups > 0 && (
            <p className="muted small-text" style={{ textAlign: 'center' }}>
              {hiddenGroups} “better together” {hiddenGroups === 1 ? 'finding is' : 'findings are'}{' '}
              shown in the list view.
            </p>
          )}
        </>
      ) : (
        <ul className="plain-list stack-sm">
          {visible.map((f) => (
            <li key={f.id}>
              <FindingCard
                finding={f}
                unitSystem={settings.unitSystem}
                onDisallow={disallow}
                onOpenHistory={() => onNavigate('history')}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
