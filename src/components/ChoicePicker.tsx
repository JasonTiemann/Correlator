import type { Item } from '../types'

/** One row of option buttons per sub-category, shown inside the item's single card. */
export function ChoicePicker({
  item,
  choices,
  onPick,
}: {
  item: Item
  choices: Record<string, string>
  onPick: (category: string, option: string) => void
}) {
  if (item.categories.length === 0) return null
  return (
    <div className="choice-picker">
      {item.categories.map((c) => (
        <div key={c.name} className="choice-row" role="group" aria-label={`${item.name}: ${c.name}`}>
          <span className="choice-label">{c.name}</span>
          <div className="choice-options">
            {c.options.map((option) => (
              <button
                key={option}
                type="button"
                className={`choice-btn ${choices[c.name] === option ? 'active' : ''}`}
                aria-pressed={choices[c.name] === option}
                onClick={() => onPick(c.name, option)}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
