import type { Entry, Item, ItemCategory } from '../types'

export const MAX_CATEGORIES = 10
export const MAX_OPTIONS = 20
/** Every combination of options is its own column in the sheet, so keep the count sane. */
export const MAX_PERMUTATIONS = 64
const MAX_LABEL = 40

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// ---- Sheet cell encoding (JSON text; empty cell means "none") --------------

export function serializeCategories(categories: ItemCategory[]): string {
  return categories.length === 0 ? '' : JSON.stringify(categories)
}

/** Tolerant: a hand-edited or missing cell yields no categories rather than an error. */
export function parseCategories(cell: unknown): ItemCategory[] {
  if (typeof cell !== 'string' || cell.trim() === '') return []
  try {
    const raw: unknown = JSON.parse(cell)
    if (!Array.isArray(raw)) return []
    const out: ItemCategory[] = []
    for (const c of raw) {
      if (!isRecord(c) || typeof c.name !== 'string' || !Array.isArray(c.options)) continue
      const options = c.options.filter((o): o is string => typeof o === 'string' && o !== '')
      if (c.name !== '' && options.length > 0) out.push({ name: c.name, options })
    }
    return out
  } catch {
    return []
  }
}

export function serializeChoices(choices: Record<string, string>): string {
  return Object.keys(choices).length === 0 ? '' : JSON.stringify(choices)
}

export function parseChoices(cell: unknown): Record<string, string> {
  if (typeof cell !== 'string' || cell.trim() === '') return {}
  try {
    const raw: unknown = JSON.parse(cell)
    if (!isRecord(raw)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') out[k] = v
    return out
  } catch {
    return {}
  }
}

// ---- Editing ---------------------------------------------------------------

/**
 * Validates and normalises categories typed into the editor. Blank options and
 * fully blank categories are dropped; anything half-filled is reported.
 */
export function cleanCategories(
  draft: ItemCategory[],
): { categories: ItemCategory[] } | { error: string } {
  const out: ItemCategory[] = []
  const names = new Set<string>()
  for (const c of draft) {
    const name = c.name.trim()
    const options = c.options.map((o) => o.trim()).filter((o) => o !== '')
    if (name === '' && options.length === 0) continue
    if (name === '') return { error: 'Give every sub-category a name.' }
    if (options.length === 0) return { error: `Add at least one option to "${name}".` }
    if (name.length > MAX_LABEL || options.some((o) => o.length > MAX_LABEL)) {
      return { error: `Names and options must be ${MAX_LABEL} characters or fewer.` }
    }
    if (names.has(name.toLowerCase())) return { error: `"${name}" is used more than once.` }
    names.add(name.toLowerCase())
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
      return { error: `"${name}" has the same option twice.` }
    }
    if (options.length > MAX_OPTIONS) {
      return { error: `"${name}" can have at most ${MAX_OPTIONS} options.` }
    }
    out.push({ name, options })
  }
  if (out.length > MAX_CATEGORIES) {
    return { error: `An item can have at most ${MAX_CATEGORIES} sub-categories.` }
  }
  const combos = permutationCount(out)
  if (combos > MAX_PERMUTATIONS) {
    return {
      error: `These sub-categories make ${combos} combinations, and each one gets its own column in your sheet. Keep it to ${MAX_PERMUTATIONS} or fewer.`,
    }
  }
  return { categories: out }
}

// ---- Permutations: every full combination of options (the sheet's columns) --

/** How many combinations the categories make (0 when there are none). */
export function permutationCount(categories: ItemCategory[]): number {
  if (categories.length === 0) return 0
  return categories.reduce((n, c) => n * c.options.length, 1)
}

/**
 * Every full combination of one option per category, in category order, e.g.
 * Amount x Healthy? -> {A little, Yes}, {A little, No}, {A lot, Yes}, {A lot, No}.
 * Empty when there are no categories.
 */
export function permutationsOf(categories: ItemCategory[]): Record<string, string>[] {
  if (categories.length === 0) return []
  let out: Record<string, string>[] = [{}]
  for (const c of categories) {
    out = out.flatMap((partial) => c.options.map((option) => ({ ...partial, [c.name]: option })))
  }
  return out
}

// ---- Logging ---------------------------------------------------------------

/** The first option of every category: what a fresh entry starts with. */
export function defaultChoices(categories: ItemCategory[]): Record<string, string> {
  return Object.fromEntries(categories.map((c) => [c.name, c.options[0]]))
}

/**
 * Final choices for a new entry: the picked option when it still exists,
 * otherwise the category's first option (e.g. the item was edited meanwhile).
 */
export function resolveChoices(
  categories: ItemCategory[],
  picked: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    categories.map((c) => {
      const p = picked[c.name]
      return [c.name, p !== undefined && c.options.includes(p) ? p : c.options[0]]
    }),
  )
}

/** "A lot · Healthy", in the order the item defines its categories. */
export function formatChoices(item: Item, choices: Record<string, string>): string {
  return item.categories
    .map((c) => choices[c.name])
    .filter((o): o is string => o !== undefined && o !== '')
    .join(' · ')
}

// ---- Breakdowns: each option of each category as its own input -------------

export interface Breakdown {
  category: string
  option: string
}

export function breakdownsOf(item: Item): Breakdown[] {
  return item.categories.flatMap((c) =>
    c.options.map((option) => ({ category: c.name, option })),
  )
}

export const breakdownLabel = (b: Breakdown): string => `${b.category}: ${b.option}`

/**
 * The entries that make up one breakdown input, e.g. only the "Amount: A lot"
 * meals. Feeding these to `dailyValue` gives that input's per-day number
 * (count for timestamps, 1/0 for yes/no, and so on). `null` keeps every entry,
 * which is the item as a whole and what general correlation should use.
 */
export function filterByBreakdown(entries: Entry[], b: Breakdown | null): Entry[] {
  return b === null ? entries : entries.filter((e) => e.choices[b.category] === b.option)
}
