import { createContext, useContext } from 'react'
import type { HistoryFill } from '../lib/google/dailySheet'
import type { HealthScopeGroup } from '../lib/google/auth'
import { ApiError } from '../lib/google/http'
import type {
  CorrelationRole,
  Entry,
  Item,
  ItemCategory,
  ItemSchedule,
  ItemType,
  Settings,
  ValueAggregation,
} from '../types'

export type Phase = 'signed-out' | 'loading' | 'ready'

export interface UserInfo {
  email: string
  name: string
  picture?: string
}

export interface NewItemInput {
  name: string
  type: ItemType
  unit: string
  min: number | null
  max: number | null
  categories: ItemCategory[]
  role?: CorrelationRole
  aggregation?: ValueAggregation
  schedule?: ItemSchedule
  /** Fills the days before today with this value; without it they stay blank in the sheet. */
  history?: HistoryFill | null
}

export interface NewEntryInput {
  itemId: string
  date: string
  timestamp: string
  value: number | null
  /** Category name -> option. Omit for items without categories. */
  choices?: Record<string, string>
}

export interface HealthState {
  connected: boolean
  granted: HealthScopeGroup[]
  syncing: boolean
  connecting: boolean
  lastSync: Date | null
  /** Connection-level problem (not linked, scopes withheld, ...). */
  message: string | null
  /** Per-item sync errors keyed by item id. */
  errors: Record<string, string>
}

export interface AppContextValue {
  phase: Phase
  loadingMessage: string
  user: UserInfo | null
  items: Item[]
  entries: Entry[]
  settings: Settings
  /** itemId -> date -> entries */
  grouped: Map<string, Map<string, Entry[]>>
  sheetUrl: string | null
  /** Number of writes still being sent to Google Sheets. */
  pendingWrites: number
  error: string | null
  sessionExpired: boolean
  health: HealthState

  clearError(): void
  signIn(): Promise<void>
  signOut(): void
  reconnect(): Promise<void>
  reload(): Promise<void>

  addItem(input: NewItemInput): Promise<void>
  updateItem(item: Item): Promise<void>
  deleteItem(id: string): Promise<void>

  addEntry(input: NewEntryInput): Promise<void>
  updateEntry(entry: Entry): Promise<void>
  deleteEntries(ids: string[]): Promise<void>
  /** Logs the day as done (with `choices`), or removes it if it already is. */
  toggleBoolean(itemId: string, date: string, choices?: Record<string, string>): Promise<void>

  saveSettings(settings: Settings): Promise<void>

  /** `reconsent` forces Google's consent screen so withheld scopes can be granted. */
  connectHealth(reconsent?: boolean): Promise<void>
  disconnectHealth(): void
  setHealthMetric(key: string, on: boolean): Promise<void>
  /** Batch version of `setHealthMetric` (one write + one sync). */
  setHealthMetrics(keys: string[], on: boolean): Promise<void>
  syncHealth(): Promise<void>
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>')
  return ctx
}

/** Keeps custom (manual) items before pulled Google Health items, preserving relative order. */
export function orderItems(items: Item[]): Item[] {
  return [
    ...items.filter((i) => i.source === 'manual'),
    ...items.filter((i) => i.source !== 'manual'),
  ]
}

/** Turns API/auth failures into something a person can act on. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.reason === 'ACCOUNT_NOT_LINKED') {
      return 'This Google account is not linked to Google Health yet. Open the Google Health app, sign in with this account, then try again.'
    }
    if (err.reason === 'SERVICE_DISABLED' || /has not been used|is disabled/i.test(err.message)) {
      return `${err.message} Enable the API in your Google Cloud project, wait a minute, then retry.`
    }
    if (err.status === 403) return `Google denied access (${err.reason || '403'}): ${err.message}`
    return `${err.message}${err.reason ? ` (${err.reason})` : ''}`
  }
  return err instanceof Error ? err.message : String(err)
}
