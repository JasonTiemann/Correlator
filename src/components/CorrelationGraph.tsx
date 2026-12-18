import { useMemo, useState } from 'react'
import { formatNumber } from '../lib/aggregate'
import type { CorrelationResult } from '../lib/correlation'
import { buildGraphLayout, NODE_RADIUS, shortNodeLabel } from '../lib/correlationGraph'

type Selection = { kind: 'node'; key: string } | { kind: 'edge'; id: string } | null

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

export function CorrelationGraph({
  results,
  onDisallow,
  onOpenHistory,
}: {
  results: CorrelationResult[]
  onDisallow: (c: CorrelationResult) => void
  onOpenHistory: () => void
}) {
  const [selection, setSelection] = useState<Selection>(null)
  const layout = useMemo(() => buildGraphLayout(results), [results])

  const selectedEdge =
    selection?.kind === 'edge' ? results.find((r) => r.id === selection.id) ?? null : null
  const selectedNode =
    selection?.kind === 'node' ? layout.nodes.find((n) => n.key === selection.key) ?? null : null

  const activeNodeKeys = useMemo(() => {
    if (!selection) return null
    const keys = new Set<string>()
    if (selection.kind === 'node') {
      keys.add(selection.key)
      for (const e of layout.edges) {
        if (e.sourceKey === selection.key) keys.add(e.targetKey)
        if (e.targetKey === selection.key) keys.add(e.sourceKey)
      }
    } else if (selectedEdge) {
      keys.add(selectedEdge.cause.key)
      keys.add(selectedEdge.effect.key)
    }
    return keys
  }, [layout.edges, selectedEdge, selection])

  const isEdgeActive = (edgeId: string, src: string, dst: string) => {
    if (!selection) return true
    if (selection.kind === 'edge') return selection.id === edgeId
    return src === selection.key || dst === selection.key
  }

  const nodeConnections = useMemo(() => {
    if (!selectedNode) return []
    return results.filter(
      (r) => r.cause.key === selectedNode.key || r.effect.key === selectedNode.key,
    )
  }, [results, selectedNode])

  const toggleNode = (key: string) =>
    setSelection((cur) => (cur?.kind === 'node' && cur.key === key ? null : { kind: 'node', key }))

  const toggleEdge = (id: string) =>
    setSelection((cur) => (cur?.kind === 'edge' && cur.id === id ? null : { kind: 'edge', id }))

  return (
    <div className="stack-sm">
      <section className="card corr-graph-card">
        <svg
          className="corr-graph-svg"
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label="Correlation network graph"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelection(null)
          }}
        >
          <defs>
            <marker
              id="corr-arrow-pos"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" className="corr-arrow-head pos" />
            </marker>
            <marker
              id="corr-arrow-neg"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" className="corr-arrow-head neg" />
            </marker>
          </defs>

          <g className="corr-edges">
            {layout.edges.map((e) => {
              const pos = e.result.r > 0
              const active = isEdgeActive(e.id, e.sourceKey, e.targetKey)
              const isSelected = selection?.kind === 'edge' && selection.id === e.id
              const strokeWidth = 1.75 + Math.abs(e.result.r) * 3.5
              const d = `M ${e.x1} ${e.y1} Q ${e.cx} ${e.cy} ${e.x2} ${e.y2}`
              const sign = pos ? '+' : '−'
              const edgeLabel = `${e.result.cause.label} ${e.result.isCausal ? 'causes' : 'correlated with'} ${e.result.effect.label}, r equals ${sign}${formatNumber(Math.abs(e.result.r), 2)}`

              return (
                <g
                  key={e.id}
                  className={`corr-edge-group ${active ? '' : 'dimmed'} ${isSelected ? 'selected' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={edgeLabel}
                  onClick={(ev) => {
                    ev.stopPropagation()
                    toggleEdge(e.id)
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault()
                      toggleEdge(e.id)
                    }
                  }}
                >
                  {/* Wide invisible hit target so thin lines are easy to tap on mobile. */}
                  <path d={d} className="corr-edge-hit" />
                  <path
                    d={d}
                    className={`corr-edge ${pos ? 'pos' : 'neg'} ${e.result.isCausal ? 'causal' : 'same-day'}`}
                    strokeWidth={strokeWidth}
                    markerEnd={
                      e.result.isCausal
                        ? pos
                          ? 'url(#corr-arrow-pos)'
                          : 'url(#corr-arrow-neg)'
                        : undefined
                    }
                  />
                  <g transform={`translate(${e.labelX}, ${e.labelY})`}>
                    <rect
                      x={e.result.isCausal ? -15 : -10}
                      y="-9"
                      width={e.result.isCausal ? 30 : 20}
                      height="18"
                      rx="9"
                      className={`corr-lag-bg ${pos ? 'pos' : 'neg'}`}
                    />
                    <text
                      y="3.5"
                      textAnchor="middle"
                      className={`corr-lag-text ${pos ? 'pos' : 'neg'}`}
                    >
                      {e.result.isCausal ? `${sign}${e.result.lagDays}d` : sign}
                    </text>
                  </g>
                </g>
              )
            })}
          </g>

          <g className="corr-nodes">
            {layout.nodes.map((node) => {
              const active = !activeNodeKeys || activeNodeKeys.has(node.key)
              const isSelected = selection?.kind === 'node' && selection.key === node.key
              const isHealth = node.series.source === 'health'
              return (
                <g
                  key={node.key}
                  className={`corr-node-group ${active ? '' : 'dimmed'} ${isSelected ? 'selected' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${node.series.label}, ${node.degree} ${node.degree === 1 ? 'link' : 'links'}`}
                  onClick={(ev) => {
                    ev.stopPropagation()
                    toggleNode(node.key)
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault()
                      toggleNode(node.key)
                    }
                  }}
                >
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={NODE_RADIUS}
                    className={`corr-node ${isHealth ? 'health' : 'manual'}`}
                  />
                  <text x={node.x} y={node.y + 4} textAnchor="middle" className="corr-node-degree">
                    {node.degree}
                  </text>
                  <text
                    x={node.labelX}
                    y={node.labelY}
                    textAnchor={node.labelAnchor}
                    className="corr-node-label"
                  >
                    {shortNodeLabel(node.series.label)}
                  </text>
                </g>
              )
            })}
          </g>
        </svg>

        <div className="corr-graph-legend small-text muted" aria-label="Graph legend">
          <span className="corr-legend-item">
            <span className="corr-legend-swatch pos" aria-hidden /> + Positive (move together)
          </span>
          <span className="corr-legend-item">
            <span className="corr-legend-swatch neg" aria-hidden /> − Negative (move opposite)
          </span>
          <span className="corr-legend-item">
            <span className="corr-legend-line solid" aria-hidden /> Cause → Effect
          </span>
          <span className="corr-legend-item">
            <span className="corr-legend-line dashed" aria-hidden /> Same-day
          </span>
        </div>
      </section>

      {selectedEdge ? (
        <section className="card corr-card" aria-live="polite">
          <div className="row gap center-v corr-meta">
            <span className={`pill ${selectedEdge.isCausal ? 'causal' : ''}`}>
              {selectedEdge.isCausal
                ? `Cause → Effect · ${selectedEdge.lagDays === 1 ? '1d lag' : `${selectedEdge.lagDays}d lag`}`
                : 'Same-day link'}
            </span>
            <span className={`pill ${selectedEdge.r > 0 ? 'pos' : 'neg'}`}>
              {selectedEdge.r > 0 ? '↗ Positive' : '↘ Negative'} ({selectedEdge.r > 0 ? '+' : '−'}
              {formatNumber(Math.abs(selectedEdge.r), 2)})
            </span>
            <button
              type="button"
              className="btn small ghost"
              style={{ marginLeft: 'auto' }}
              onClick={() => setSelection(null)}
            >
              Clear
            </button>
          </div>
          <h3 className="corr-title">
            {selectedEdge.cause.label}
            <span className="corr-arrow" aria-hidden>
              {selectedEdge.isCausal ? ' → ' : ' ↔ '}
            </span>
            {selectedEdge.effect.label}
          </h3>
          <p className="muted small-text corr-desc">{describeLink(selectedEdge)}</p>
          <div className="row gap center-v corr-footer">
            <span className="muted small-text corr-stats">
              r = {selectedEdge.r > 0 ? '+' : '−'}
              {formatNumber(Math.abs(selectedEdge.r), 2)} · p {formatPValue(selectedEdge.pValue)} ·{' '}
              {selectedEdge.sampleSize} days
            </span>
            <div className="row gap">
              <button
                type="button"
                className="btn small ghost"
                onClick={() => {
                  onDisallow(selectedEdge)
                  setSelection(null)
                }}
              >
                Disallow
              </button>
              <button type="button" className="btn small ghost" onClick={onOpenHistory}>
                History
              </button>
            </div>
          </div>
        </section>
      ) : selectedNode ? (
        <section className="card stack-sm" aria-live="polite">
          <div className="row gap center-v">
            <h3 className="corr-title grow">{selectedNode.series.label}</h3>
            <button type="button" className="btn small ghost" onClick={() => setSelection(null)}>
              Clear
            </button>
          </div>
          <ul className="plain-list stack-sm">
            {nodeConnections.map((c) => {
              const sign = c.r > 0 ? '+' : '−'
              return (
                <li key={c.id} className="row gap center-v">
                  <button
                    type="button"
                    className="btn small ghost grow"
                    style={{ textAlign: 'left' }}
                    onClick={() => setSelection({ kind: 'edge', id: c.id })}
                  >
                    {c.cause.label} {c.isCausal ? '→' : '↔'} {c.effect.label}
                  </button>
                  <span className={`pill ${c.r > 0 ? 'pos' : 'neg'}`}>
                    {sign}
                    {formatNumber(Math.abs(c.r), 2)}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ) : (
        <p className="muted small-text" style={{ textAlign: 'center' }}>
          Tap any node or link to inspect its correlations.
        </p>
      )}
    </div>
  )
}
