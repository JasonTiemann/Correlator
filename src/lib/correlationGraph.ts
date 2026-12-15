import type { CorrelationResult, Series } from './correlation'

export const GRAPH_WIDTH = 680
export const GRAPH_HEIGHT = 440
export const NODE_RADIUS = 16

export interface GraphNode {
  key: string
  series: Series
  x: number
  y: number
  degree: number
  labelX: number
  labelY: number
  labelAnchor: 'start' | 'middle' | 'end'
}

export interface GraphEdge {
  id: string
  result: CorrelationResult
  sourceKey: string
  targetKey: string
  x1: number
  y1: number
  x2: number
  y2: number
  cx: number
  cy: number
  labelX: number
  labelY: number
}

export interface GraphLayout {
  width: number
  height: number
  nodes: GraphNode[]
  edges: GraphEdge[]
}

function truncateLabel(label: string, max = 18): string {
  return label.length <= max ? label : `${label.slice(0, max - 1)}…`
}

export function shortNodeLabel(label: string): string {
  return truncateLabel(label, 18)
}

/**
 * Computes a deterministic 2D network layout for correlation results.
 *
 * Nodes are arranged on an ellipse with generous margins for outward labels,
 * and edges stop cleanly at each node's perimeter so arrowheads remain crisp.
 */
export function buildGraphLayout(results: CorrelationResult[]): GraphLayout {
  const width = GRAPH_WIDTH
  const height = GRAPH_HEIGHT
  if (results.length === 0) return { width, height, nodes: [], edges: [] }

  const seriesMap = new Map<string, Series>()
  const degreeMap = new Map<string, number>()
  for (const r of results) {
    seriesMap.set(r.cause.key, r.cause)
    seriesMap.set(r.effect.key, r.effect)
    degreeMap.set(r.cause.key, (degreeMap.get(r.cause.key) ?? 0) + 1)
    degreeMap.set(r.effect.key, (degreeMap.get(r.effect.key) ?? 0) + 1)
  }

  const ordered = [...seriesMap.values()].sort((a, b) => {
    const degDiff = (degreeMap.get(b.key) ?? 0) - (degreeMap.get(a.key) ?? 0)
    return degDiff !== 0 ? degDiff : a.label.localeCompare(b.label)
  })

  const cx = width / 2
  const cy = height / 2
  const rx = ordered.length === 2 ? 150 : 155
  const ry = ordered.length === 2 ? 0 : 135
  const n = ordered.length

  const nodes: GraphNode[] = ordered.map((series, idx) => {
    // Start at top (-pi/2) for 3+ nodes, or left/right for 2 nodes.
    const angle = n === 2 ? (idx === 0 ? Math.PI : 0) : -Math.PI / 2 + (2 * Math.PI * idx) / n
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const x = cx + rx * cos
    const y = cy + ry * sin

    const labelOffset = NODE_RADIUS + 10
    let labelAnchor: GraphNode['labelAnchor'] = 'middle'
    let labelX = x
    let labelY = y

    if (n === 2) {
      labelAnchor = 'middle'
      labelY = y + NODE_RADIUS + 18
    } else if (Math.abs(cos) > 0.35) {
      labelAnchor = cos > 0 ? 'start' : 'end'
      labelX = x + Math.sign(cos) * labelOffset
      labelY = y + 4
    } else {
      labelAnchor = 'middle'
      labelY = y + (sin >= 0 ? NODE_RADIUS + 16 : -(NODE_RADIUS + 8))
    }

    return {
      key: series.key,
      series,
      x,
      y,
      degree: degreeMap.get(series.key) ?? 0,
      labelX,
      labelY,
      labelAnchor,
    }
  })

  const byKey = new Map(nodes.map((node) => [node.key, node]))
  const edges: GraphEdge[] = []

  for (const result of results) {
    const src = byKey.get(result.cause.key)
    const dst = byKey.get(result.effect.key)
    if (!src || !dst) continue

    const dx = dst.x - src.x
    const dy = dst.y - src.y
    const dist = Math.hypot(dx, dy) || 1
    const ux = dx / dist
    const uy = dy / dist

    const startPad = NODE_RADIUS + 3
    const endPad = result.isCausal ? NODE_RADIUS + 8 : NODE_RADIUS + 3
    const x1 = src.x + ux * startPad
    const y1 = src.y + uy * startPad
    const x2 = dst.x - ux * endPad
    const y2 = dst.y - uy * endPad

    // Slight perpendicular curve for causal arrows so direction and lag label read clearly.
    const bend = result.isCausal ? Math.min(26, dist * 0.1) : 0
    const mx = (x1 + x2) / 2
    const my = (y1 + y2) / 2
    const qx = mx - uy * bend
    const qy = my + ux * bend
    // Midpoint of quadratic Bezier at t=0.5 is 0.25*P0 + 0.5*Q + 0.25*P1.
    const labelX = 0.25 * x1 + 0.5 * qx + 0.25 * x2
    const labelY = 0.25 * y1 + 0.5 * qy + 0.25 * y2

    edges.push({
      id: result.id,
      result,
      sourceKey: src.key,
      targetKey: dst.key,
      x1,
      y1,
      x2,
      y2,
      cx: qx,
      cy: qy,
      labelX,
      labelY,
    })
  }

  return { width, height, nodes, edges }
}
