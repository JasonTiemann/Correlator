import { useState } from 'react'
import { resolveChoices } from '../lib/categories'
import type { Item } from '../types'

/**
 * Selection state for logging an entry. Every category starts on its first
 * option; `reset` returns to that after an entry is logged so one-off choices
 * (a big meal) don't silently carry over to the next entry.
 */
export function useChoices(item: Item) {
  const [picked, setPicked] = useState<Record<string, string>>({})
  return {
    choices: resolveChoices(item.categories, picked),
    pick: (category: string, option: string) => setPicked((p) => ({ ...p, [category]: option })),
    reset: () => setPicked({}),
  }
}
