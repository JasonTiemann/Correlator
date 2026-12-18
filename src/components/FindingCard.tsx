import { formatNumber } from '../lib/aggregate'
import type { Confidence, CorrelationResult, CorrelationStrength } from '../lib/correlation'
import {
  describeCondition,
  describeFinding,
  findingStats,
  WEEKDAY_PATTERN_NOTE,
} from '../lib/correlationText'
import type { UnitSystem } from '../types'

const STRENGTH_LABELS: Record<CorrelationStrength, string> = {
  strong: 'Strong',
  moderate: 'Moderate',
  mild: 'Mild',
}

const CONFIDENCE_LABELS: Record<Confidence, string> = {
  'very likely': 'Very likely',
  likely: 'Likely',
  possible: 'Possible',
}

function kindPill(f: CorrelationResult): { text: string; className: string } {
  switch (f.kind) {
    case 'pair':
      return f.isCausal
        ? { text: `Cause → Effect · ${f.lagDays}d lag`, className: 'causal' }
        : { text: 'Same-day link', className: '' }
    case 'trigger':
      return { text: `Within ${formatNumber(f.windowMinutes / 60, 1)} h`, className: 'causal' }
    case 'group':
      return { text: 'Better together', className: 'group' }
  }
}

function effectPill(f: CorrelationResult): string {
  const strength = STRENGTH_LABELS[f.strength]
  switch (f.kind) {
    case 'pair': {
      const sign = f.r > 0 ? '+' : '−'
      return `${f.r > 0 ? '↗ Positive' : '↘ Negative'} · ${strength} (${sign}${formatNumber(Math.abs(f.r), 2)})`
    }
    case 'trigger':
      return `↗ ${formatNumber(f.lift, 1)}× more often · ${strength}`
    case 'group':
      return `${f.sign > 0 ? '↗ Higher' : '↘ Lower'} together · ${strength}`
  }
}

export function FindingTitle({
  finding: f,
  unitSystem,
}: {
  finding: CorrelationResult
  unitSystem: UnitSystem
}) {
  if (f.kind === 'group') {
    const a = describeCondition(f.conditions[0], unitSystem)
    const b = describeCondition(f.conditions[1], unitSystem)
    return (
      <h3 className="corr-title" aria-label={`${a} and ${b}, then ${f.effect.label}`}>
        {a}
        <span className="corr-group-plus" aria-hidden>
          {' + '}
        </span>
        {b}
        <span className="corr-arrow" aria-hidden>
          {' → '}
        </span>
        {f.effect.label}
      </h3>
    )
  }
  const directed = f.kind === 'trigger' || f.isCausal
  return (
    <h3
      className="corr-title"
      aria-label={`${f.cause.label} ${directed ? 'followed by' : 'and'} ${f.effect.label}`}
    >
      {f.cause.label}
      <span className="corr-arrow" aria-hidden>
        {directed ? ' → ' : ' ↔ '}
      </span>
      {f.effect.label}
    </h3>
  )
}

export function FindingCard({
  finding: f,
  unitSystem,
  onDisallow,
  onOpenHistory,
  onClear,
}: {
  finding: CorrelationResult
  unitSystem: UnitSystem
  onDisallow: (f: CorrelationResult) => void
  onOpenHistory: () => void
  onClear?: () => void
}) {
  const kind = kindPill(f)
  const pct = Math.round(Math.min(1, f.score) * 100)
  return (
    <div className="card corr-card">
      <div className="row gap center-v corr-meta">
        <span className={`pill ${kind.className}`}>{kind.text}</span>
        <span className={`pill ${f.sign > 0 ? 'pos' : 'neg'}`}>{effectPill(f)}</span>
        <span className="pill">{CONFIDENCE_LABELS[f.confidence]}</span>
        {onClear && (
          <button
            type="button"
            className="btn small ghost"
            style={{ marginLeft: 'auto' }}
            onClick={onClear}
          >
            Clear
          </button>
        )}
      </div>

      <FindingTitle finding={f} unitSystem={unitSystem} />

      <p className="muted small-text corr-desc">{describeFinding(f, unitSystem)}</p>
      {f.kind === 'pair' && f.weekdayPattern && (
        <p className="muted small-text corr-note">{WEEKDAY_PATTERN_NOTE}</p>
      )}

      <div className="corr-meter" aria-hidden>
        <div className={`corr-meter-fill ${f.sign > 0 ? 'pos' : 'neg'}`} style={{ width: `${pct}%` }} />
      </div>

      <div className="row gap center-v corr-footer">
        <span className="muted small-text corr-stats">{findingStats(f)}</span>
        <div className="row gap">
          <button
            type="button"
            className="btn small ghost"
            onClick={() => onDisallow(f)}
            aria-label="Disallow this correlation"
          >
            Disallow
          </button>
          <button type="button" className="btn small ghost" onClick={onOpenHistory}>
            History
          </button>
        </div>
      </div>
    </div>
  )
}
