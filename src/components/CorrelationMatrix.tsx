import { useMemo, useState } from 'react'
import { formatNumber } from '../lib/aggregate'
import {
  filterCorrelationMatrix,
  type CorrelationMatrix as Matrix,
  type CorrelationResult,
} from '../lib/correlation'
import { shortNodeLabel } from '../lib/correlationGraph'
import { formatPValue } from '../lib/correlationText'
import type { Item, UnitSystem } from '../types'
import { FindingCard } from './FindingCard'

const CELL = 34
const LEFT = 116
const TOP = 8
const LABEL_ROOM = 96
const RIGHT = 56

const shortR = (r: number) => `${r < 0 ? '−' : ''}${Math.abs(r).toFixed(2).replace(/^0/, '')}`

/**
 * Lower-triangle matrix of same-day correlations. Row i holds i cells (one per
 * earlier item), so every pair appears once and the empty upper half is left out.
 */
export function CorrelationMatrix({
  matrix,
  items,
  results,
  unitSystem,
  onDisallow,
  onOpenHistory,
}: {
  matrix: Matrix
  /** Every item, so the picker also lists ones the matrix cannot compare yet. */
  items: Item[]
  results: CorrelationResult[]
  unitSystem: UnitSystem
  onDisallow: (f: CorrelationResult) => void
  onOpenHistory: () => void
}) {
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [selected, setSelected] = useState<{ keyA: string; keyB: string } | null>(null)

  const includedKeys = useMemo(
    () => new Set(matrix.series.map((s) => s.key).filter((k) => !excluded.has(k))),
    [matrix.series, excluded],
  )
  const filtered = useMemo(
    () => filterCorrelationMatrix(matrix, includedKeys),
    [matrix, includedKeys],
  )
  const hasBothSources = useMemo(
    () =>
      matrix.series.some((s) => s.source === 'manual') &&
      matrix.series.some((s) => s.source === 'health'),
    [matrix.series],
  )
  // Items the matrix has no column for (too little overlapping data, or no entries yet).
  const unavailable = useMemo(() => {
    const inMatrix = new Set(matrix.series.map((s) => s.key))
    return items.filter((i) => i.enabled && !inMatrix.has(i.id))
  }, [items, matrix.series])

  const toggleItem = (key: string) => {
    setExcluded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const selectOnlySource = (source: 'manual' | 'health') => {
    setExcluded(new Set(matrix.series.filter((s) => s.source !== source).map((s) => s.key)))
  }

  const detail = useMemo(() => {
    if (!selected || !filtered) return null
    const idxA = filtered.series.findIndex((s) => s.key === selected.keyA)
    const idxB = filtered.series.findIndex((s) => s.key === selected.keyB)
    if (idxA === -1 || idxB === -1) return null
    const row = Math.max(idxA, idxB)
    const col = Math.min(idxA, idxB)
    const a = filtered.series[row]
    const b = filtered.series[col]
    const cell = filtered.cells[row][col]
    const findings = results.filter(
      (f) =>
        f.kind !== 'group' &&
        ((f.cause.key === a.key && f.effect.key === b.key) ||
          (f.cause.key === b.key && f.effect.key === a.key)),
    )
    return { a, b, cell, findings }
  }, [selected, filtered, results])

  const series = filtered?.series ?? []
  const cells = filtered?.cells ?? []
  const last = series.length - 1
  const width = LEFT + last * CELL + RIGHT
  const height = TOP + last * CELL + LABEL_ROOM

  return (
    <div className="stack-sm">
      <section className="card corr-matrix-card">
        <div className="corr-matrix-toolbar">
          <button
            type="button"
            className="btn small"
            aria-expanded={pickerOpen || filtered === null}
            onClick={() => setPickerOpen((open) => !open)}
          >
            Items ({includedKeys.size}/{matrix.series.length}) {pickerOpen || filtered === null ? '▴' : '▾'}
          </button>
          {includedKeys.size < matrix.series.length && (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => setExcluded(new Set())}
            >
              Show all
            </button>
          )}
        </div>

        {(pickerOpen || filtered === null) && (
          <div className="corr-matrix-picker">
            <div className="row gap wrap">
              <button
                type="button"
                className="btn small ghost"
                onClick={() => setExcluded(new Set())}
              >
                All
              </button>
              <button
                type="button"
                className="btn small ghost"
                onClick={() => setExcluded(new Set(matrix.series.map((s) => s.key)))}
              >
                None
              </button>
              {hasBothSources && (
                <>
                  <button
                    type="button"
                    className="btn small ghost"
                    onClick={() => selectOnlySource('manual')}
                  >
                    Custom
                  </button>
                  <button
                    type="button"
                    className="btn small ghost"
                    onClick={() => selectOnlySource('health')}
                  >
                    Google Health
                  </button>
                </>
              )}
            </div>
            <div className="corr-matrix-chips" role="group" aria-label="Matrix items">
              {matrix.series.map((s) => {
                const included = !excluded.has(s.key)
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={included}
                    className={`corr-matrix-chip ${included ? 'active' : ''} ${s.source === 'health' ? 'health' : ''}`}
                    onClick={() => toggleItem(s.key)}
                  >
                    {s.label}
                  </button>
                )
              })}
              {unavailable.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  disabled
                  className="corr-matrix-chip"
                  title="Not enough overlapping days with other items yet"
                >
                  {i.name} · not enough data
                </button>
              ))}
            </div>
          </div>
        )}

        {filtered === null ? (
          <p className="muted small-text" style={{ textAlign: 'center' }}>
            Select at least 2 items to compare.
          </p>
        ) : (
          <>
            <div className="corr-matrix-scroll">
              <svg
                className="corr-matrix-svg"
                width={width}
                height={height}
                viewBox={`0 0 ${width} ${height}`}
                role="group"
                aria-label="Correlation matrix, each pair of items once"
              >
                {series.slice(1).map((s, k) => (
                  <text
                    key={`row-${s.key}`}
                    className="corr-matrix-label"
                    x={LEFT - 8}
                    y={TOP + k * CELL + CELL / 2 + 4}
                    textAnchor="end"
                  >
                    {shortNodeLabel(s.label)}
                  </text>
                ))}
                {series.slice(0, last).map((s, col) => {
                  const x = LEFT + col * CELL + CELL / 2
                  const y = TOP + last * CELL + 12
                  return (
                    <text
                      key={`col-${s.key}`}
                      className="corr-matrix-label"
                      transform={`translate(${x} ${y}) rotate(45)`}
                      textAnchor="start"
                    >
                      {shortNodeLabel(s.label)}
                    </text>
                  )
                })}

                {cells.map((row, i) =>
                  row.map((cell, col) => {
                    const x = LEFT + col * CELL
                    const y = TOP + (i - 1) * CELL
                    const keyA = series[i].key
                    const keyB = series[col].key
                    const isSelected =
                      (selected?.keyA === keyA && selected?.keyB === keyB) ||
                      (selected?.keyA === keyB && selected?.keyB === keyA)
                    const name = `${series[i].label} and ${series[col].label}`
                    if (!cell) {
                      return (
                        <rect
                          key={`${keyA}-${keyB}`}
                          className="corr-matrix-empty"
                          x={x + 1}
                          y={y + 1}
                          width={CELL - 2}
                          height={CELL - 2}
                          rx="5"
                          aria-label={`${name}: not enough data to compare`}
                        />
                      )
                    }
                    const strength = Math.min(1, Math.abs(cell.r))
                    return (
                      <g
                        key={`${keyA}-${keyB}`}
                        className={`corr-matrix-cell ${cell.reliable ? 'reliable' : 'weak'} ${isSelected ? 'selected' : ''}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${name}: r ${cell.r > 0 ? 'plus' : 'minus'} ${formatNumber(Math.abs(cell.r), 2)}, ${cell.reliable ? 'reliable' : 'not reliable'}`}
                        aria-pressed={isSelected}
                        onClick={() => setSelected(isSelected ? null : { keyA, keyB })}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter' || ev.key === ' ') {
                            ev.preventDefault()
                            setSelected(isSelected ? null : { keyA, keyB })
                          }
                        }}
                      >
                        <rect
                          className={cell.r > 0 ? 'pos' : 'neg'}
                          x={x + 1}
                          y={y + 1}
                          width={CELL - 2}
                          height={CELL - 2}
                          rx="5"
                          fillOpacity={0.1 + 0.8 * strength}
                        />
                        <text x={x + CELL / 2} y={y + CELL / 2 + 3.5} textAnchor="middle">
                          {shortR(cell.r)}
                        </text>
                      </g>
                    )
                  }),
                )}
              </svg>
            </div>
            <div className="corr-graph-legend" aria-label="Matrix legend">
              <span className="corr-legend-item">
                <span className="corr-matrix-swatch neg" aria-hidden /> − Opposite
              </span>
              <span className="corr-legend-item">
                <span className="corr-matrix-swatch pos" aria-hidden /> + Together
              </span>
              <span className="corr-legend-item">
                <span className="corr-matrix-swatch reliable" aria-hidden /> Outlined: passes the checks
              </span>
              <span className="corr-legend-item">
                <span className="corr-matrix-swatch weak" aria-hidden /> Faint: could be chance
              </span>
            </div>
          </>
        )}
      </section>

      {detail ? (
        <section aria-live="polite" className="stack-sm">
          <div className="card corr-card">
            <div className="row gap center-v corr-meta">
              <span className={`pill ${detail.cell?.reliable ? 'pos' : ''}`}>
                {detail.cell ? (detail.cell.reliable ? 'Reliable' : 'Not reliable') : 'No data'}
              </span>
              <button
                type="button"
                className="btn small ghost"
                style={{ marginLeft: 'auto' }}
                onClick={() => setSelected(null)}
              >
                Clear
              </button>
            </div>
            <h3 className="corr-title">
              {detail.b.label} <span aria-hidden>↔</span> {detail.a.label}
            </h3>
            <p className="muted small-text corr-desc">
              {detail.cell
                ? `Same day: r = ${detail.cell.r > 0 ? '+' : '−'}${formatNumber(Math.abs(detail.cell.r), 2)} (${detail.cell.method === 'phi' ? 'phi' : 'rankit'}) · p ${formatPValue(detail.cell.p)} · q ${formatPValue(detail.cell.q)} · ${detail.cell.n} days`
                : 'Not enough overlapping days to compare these two.'}
            </p>
          </div>
          {detail.findings.map((f) => (
            <FindingCard
              key={f.id}
              finding={f}
              unitSystem={unitSystem}
              onDisallow={(x) => {
                onDisallow(x)
                setSelected(null)
              }}
              onOpenHistory={onOpenHistory}
            />
          ))}
        </section>
      ) : (
        <p className="muted small-text" style={{ textAlign: 'center' }}>
          Tap a square to see the details. Each pair appears once.
        </p>
      )}
    </div>
  )
}
