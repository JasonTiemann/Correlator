import { MAX_CATEGORIES, MAX_OPTIONS } from '../lib/categories'
import type { ItemCategory } from '../types'

/**
 * Edits sub-categories as a draft: blank names/options are allowed while typing
 * and cleaned up on save (see `cleanCategories`). Option order matters, because
 * the first option is what a new entry starts with.
 */
export function CategoriesEditor({
  value,
  onChange,
}: {
  value: ItemCategory[]
  onChange: (next: ItemCategory[]) => void
}) {
  const setCategory = (index: number, next: ItemCategory) =>
    onChange(value.map((c, i) => (i === index ? next : c)))

  return (
    <fieldset className="categories-editor">
      <legend>Sub-categories (optional)</legend>
      <p className="muted small-text">
        Add detail to every entry, like Amount or Healthiness. Each one is tracked on its own and
        still counts toward the item. The first option is the default when logging.
      </p>
      {value.map((category, ci) => (
        <div key={ci} className="category-box">
          <div className="row gap">
            <label className="field grow">
              <span>Category name</span>
              <input
                value={category.name}
                maxLength={40}
                placeholder="e.g. Amount"
                onChange={(e) => setCategory(ci, { ...category, name: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Remove sub-category ${category.name || ci + 1}`}
              title="Remove sub-category"
              onClick={() => onChange(value.filter((_, i) => i !== ci))}
            >
              ×
            </button>
          </div>
          <ul className="plain-list stack-sm">
            {category.options.map((option, oi) => (
              <li key={oi} className="row gap">
                <input
                  className="grow"
                  value={option}
                  maxLength={40}
                  placeholder={oi === 0 ? 'Default option, e.g. A little' : 'Option'}
                  aria-label={`${category.name || 'Category'} option ${oi + 1}`}
                  onChange={(e) =>
                    setCategory(ci, {
                      ...category,
                      options: category.options.map((o, i) => (i === oi ? e.target.value : o)),
                    })
                  }
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove option ${option || oi + 1}`}
                  title="Remove option"
                  onClick={() =>
                    setCategory(ci, {
                      ...category,
                      options: category.options.filter((_, i) => i !== oi),
                    })
                  }
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div>
            <button
              type="button"
              className="btn small"
              disabled={category.options.length >= MAX_OPTIONS}
              onClick={() => setCategory(ci, { ...category, options: [...category.options, ''] })}
            >
              + Add option
            </button>
          </div>
        </div>
      ))}
      <div>
        <button
          type="button"
          className="btn small"
          disabled={value.length >= MAX_CATEGORIES}
          onClick={() => onChange([...value, { name: '', options: ['', ''] }])}
        >
          + Add sub-category
        </button>
      </div>
    </fieldset>
  )
}
