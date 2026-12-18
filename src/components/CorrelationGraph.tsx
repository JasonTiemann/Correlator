import { useMemo, useState } from 'react'
import { formatNumber } from '../lib/aggregate'
import { isDirected, type CorrelationResult, type LinkFinding } from '../lib/correlation'
import { buildGraphLayout, edgeBadge, NODE_RADIUS, shortNodeLabel } from '../lib/correlationGraph'
import type { UnitSystem } from '../types'
import { FindingCard } from './FindingCard'

type Selection = { kind: 'node'; key: string } | { kind: 'edge'; id: string } | null

export function CorrelationGraph({
  results,
  unitSystem,
  onDisallow,
  onOpenHistory,
}: {
  results: LinkFinding[]
  unitSystem: UnitSystem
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

  if (results.length === 0) {
    return (
      <section className="card empty">
        <h3>No graph links yet</h3>
        <p className="muted">
          No pairwise correlations have crossed the statistical threshold yet. Keep logging to see
          items and links appear here.
        </p>
      </section>
    )
  }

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
              const pos = e.result.sign > 0
              const directed = isDirected(e.result)
              const active = isEdgeActive(e.id, e.sourceKey, e.targetKey)
              const isSelected = selection?.kind === 'edge' && selection.id === e.id
              const strokeWidth = 1.75 + Math.min(1, e.result.score) * 3.5
              const d = `M ${e.x1} ${e.y1} Q ${e.cx} ${e.cy} ${e.x2} ${e.y2}`
              const style =
                e.result.kind === 'trigger' ? 'trigger' : e.result.isCausal ? 'causal' : 'same-day'
              const edgeLabel =
                e.result.kind === 'trigger'
                  ? `${e.result.effect.label} often follows ${e.result.cause.label} within hours`
                  : `${e.result.cause.label} ${directed ? 'is followed by' : 'goes with'} ${e.result.effect.label}, r equals ${pos ? '+' : '−'}${formatNumber(Math.abs(e.result.r), 2)}`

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
                    className={`corr-edge ${pos ? 'pos' : 'neg'} ${style}`}
                    strokeWidth={strokeWidth}
                    markerEnd={
                      directed ? (pos ? 'url(#corr-arrow-pos)' : 'url(#corr-arrow-neg)') : undefined
                    }
                  />
                </g>
              )
            })}
          </g>

          {/* Badges above every edge's wide hit path, so each one stays tappable. */}
          <g className="corr-badges" aria-hidden>
            {layout.edges.map((e) => {
              const pos = e.result.sign > 0
              const badge = edgeBadge(e.result)
              const active = isEdgeActive(e.id, e.sourceKey, e.targetKey)
              return (
                <g
                  key={e.id}
                  className={`corr-edge-group ${active ? '' : 'dimmed'}`}
                  transform={`translate(${e.labelX}, ${e.labelY})`}
                  onClick={(ev) => {
                    ev.stopPropagation()
                    toggleEdge(e.id)
                  }}
                >
                  <rect
                    x={badge.length > 1 ? -15 : -10}
                    y="-9"
                    width={badge.length > 1 ? 30 : 20}
                    height="18"
                    rx="9"
                    className={`corr-lag-bg ${pos ? 'pos' : 'neg'}`}
                  />
                  <text y="3.5" textAnchor="middle" className={`corr-lag-text ${pos ? 'pos' : 'neg'}`}>
                    {badge}
                  </text>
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
          {results.some((r) => r.kind === 'trigger') && (
            <span className="corr-legend-item">
              <span className="corr-legend-line dotted" aria-hidden /> Within hours
            </span>
          )}
        </div>
      </section>

      {selectedEdge ? (
        <section aria-live="polite">
          <FindingCard
            finding={selectedEdge}
            unitSystem={unitSystem}
            onDisallow={(f) => {
              onDisallow(f)
              setSelection(null)
            }}
            onOpenHistory={onOpenHistory}
            onClear={() => setSelection(null)}
          />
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
            {nodeConnections.map((c) => (
              <li key={c.id} className="row gap center-v">
                <button
                  type="button"
                  className="btn small ghost grow"
                  style={{ textAlign: 'left' }}
                  onClick={() => setSelection({ kind: 'edge', id: c.id })}
                >
                  {c.cause.label} {isDirected(c) ? '→' : '↔'} {c.effect.label}
                </button>
                <span className={`pill ${c.sign > 0 ? 'pos' : 'neg'}`}>
                  {c.kind === 'trigger'
                    ? `${formatNumber(c.lift, 1)}×`
                    : `${c.sign > 0 ? '+' : '−'}${formatNumber(Math.abs(c.r), 2)}`}
                </span>
              </li>
            ))}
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
