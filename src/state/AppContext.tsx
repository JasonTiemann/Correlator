import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { groupEntriesByItemAndDate, scheduledValueForDate } from '../lib/aggregate'
import { newId, todayKey } from '../lib/dates'
import { auth, AuthRequiredError, HEALTH_SCOPE_URLS, redirectAuthError } from '../lib/google/auth'
import { changedEntries, getHealthIdentity, syncHealthItems } from '../lib/google/health'
import { historyEntries, normalizeDays } from '../lib/google/dailySheet'
import { apiFetch } from '../lib/google/http'
import { SheetsStore } from '../lib/google/sheets'
import { HEALTH_METRICS_BY_KEY } from '../lib/healthCatalog'
import { convertEntriesForType } from '../lib/itemType'
import { DEFAULT_SETTINGS, type Entry, type Item, type Settings } from '../types'
import {
  AppContext,
  errorMessage,
  orderItems,
  type AppContextValue,
  type HealthState,
  type NewEntryInput,
  type NewItemInput,
  type Phase,
  type UserInfo,
} from './app'

function mergeEntries(prev: Entry[], incoming: Entry[]): Entry[] {
  if (incoming.length === 0) return prev
  const byId = new Map(incoming.map((e) => [e.id, e]))
  const merged = prev.map((e) => byId.get(e.id) ?? e)
  const known = new Set(prev.map((e) => e.id))
  for (const e of incoming) if (!known.has(e.id)) merged.push(e)
  return merged
}

const dayPair = (e: Entry): [string, string] => [e.itemId, e.date]

function entryTimestampFor(date: string): string {
  // Entries for today use "now"; for other days we use noon so ordering is sensible.
  if (date === todayKey()) return new Date().toISOString()
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d, 12, 0, 0, 0).toISOString()
}

export function AppProvider({ children }: { children: ReactNode }) {
  // Start in "loading" when a previous session exists so the sign-in screen doesn't flash.
  const [phase, setPhase] = useState<Phase>(() => (auth.hasSession() ? 'loading' : 'signed-out'))
  const [loadingMessage, setLoadingMessage] = useState(() =>
    auth.hasSession() ? 'Restoring your session…' : '',
  )
  const [user, setUser] = useState<UserInfo | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [sheetUrl, setSheetUrl] = useState<string | null>(null)
  const [pendingWrites, setPendingWrites] = useState(0)
  const [error, setError] = useState<string | null>(redirectAuthError || null)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [health, setHealth] = useState<HealthState>({
    connected: false,
    granted: [],
    syncing: false,
    connecting: false,
    lastSync: null,
    message: null,
    errors: {},
  })

  const storeRef = useRef<SheetsStore | null>(null)
  // Latest state for use inside async callbacks (kept current after every commit).
  const itemsRef = useRef(items)
  const entriesRef = useRef(entries)
  const settingsRef = useRef(settings)
  useEffect(() => {
    itemsRef.current = items
    entriesRef.current = entries
    settingsRef.current = settings
  }, [items, entries, settings])

  // Keep health connection flags in sync with the auth module.
  useEffect(() => {
    const update = () =>
      setHealth((h) => ({
        ...h,
        connected: auth.isSignedIn('health'),
        granted: auth.grantedHealthGroups(),
      }))
    return auth.subscribe(update)
  }, [])

  const grouped = useMemo(() => groupEntriesByItemAndDate(entries), [entries])

  const handleFailure = useCallback((err: unknown, prefix?: string) => {
    if (err instanceof AuthRequiredError && err.service === 'core') setSessionExpired(true)
    const msg = errorMessage(err)
    setError(prefix ? `${prefix} ${msg}` : msg)
  }, [])

  const load = useCallback(async (store: SheetsStore) => {
    const data = await store.load()
    setItems(data.items)
    setEntries(data.entries)
    setSettings(data.settings)
  }, [])

  const reload = useCallback(async () => {
    const store = storeRef.current
    if (!store) return
    try {
      await load(store)
    } catch (err) {
      handleFailure(err, 'Could not refresh from Google Sheets.')
    }
  }, [load, handleFailure])

  /** Runs a sheet write in the background; on failure, reloads the truth from the sheet. */
  const persist = useCallback(
    async (job: (store: SheetsStore) => Promise<void>) => {
      const store = storeRef.current
      if (!store) return
      setPendingWrites((n) => n + 1)
      try {
        await job(store)
      } catch (err) {
        handleFailure(err, "Couldn't save to Google Sheets.")
        try {
          await load(store)
        } catch {
          /* keep optimistic state if the reload fails too */
        }
      } finally {
        setPendingWrites((n) => n - 1)
      }
    },
    [handleFailure, load],
  )

  /**
   * Starts a session. Interactive by default; with `restore` it reuses a stored
   * token or silently re-authorizes, and quietly falls back to the sign-in screen.
   */
  const startSession = useCallback(
    async (restore: boolean) => {
    if (!restore) setError(null)
    setPhase('loading')
    try {
      setLoadingMessage(restore ? 'Restoring your session…' : 'Signing in with Google…')
      if (!restore) await auth.signIn('core')
      else if (!auth.isSignedIn('core')) await auth.signIn('core', { prompt: 'none' })
      const info = await apiFetch<{ email?: string; name?: string; picture?: string }>(
        'core',
        'https://www.googleapis.com/oauth2/v3/userinfo',
      )
      const email = info.email ?? ''
      auth.rememberUser(email)
      setUser({ email, name: info.name ?? email, picture: info.picture })

      setLoadingMessage('Finding your Correlator spreadsheet…')
      const store = await SheetsStore.open()
      storeRef.current = store
      setSheetUrl(store.url)

      setLoadingMessage('Loading your data…')
      await load(store)
      setSessionExpired(false)
      if (await auth.restoreHealth()) {
        setHealth((h) => ({ ...h, connected: true, granted: auth.grantedHealthGroups() }))
      }
      setPhase('ready')
    } catch (err) {
      setPhase('signed-out')
      if (!restore) handleFailure(err)
    }
    },
    [handleFailure, load],
  )

  const signIn = useCallback(() => startSession(false), [startSession])

  // Restore the previous session after a refresh instead of asking to sign in again.
  const restoreAttempted = useRef(false)
  useEffect(() => {
    if (restoreAttempted.current || !auth.hasSession()) return
    restoreAttempted.current = true
    void startSession(true)
  }, [startSession])

  const signOut = useCallback(() => {
    auth.signOut()
    storeRef.current = null
    setUser(null)
    setItems([])
    setEntries([])
    setSettings(DEFAULT_SETTINGS)
    setSheetUrl(null)
    setSessionExpired(false)
    setError(null)
    setHealth((h) => ({ ...h, connected: false, granted: [], message: null, errors: {} }))
    setPhase('signed-out')
  }, [])

  const reconnect = useCallback(async () => {
    try {
      await auth.signIn('core')
      setSessionExpired(false)
      setError(null)
      await reload()
    } catch (err) {
      handleFailure(err)
    }
  }, [handleFailure, reload])

  // ---- Items -----------------------------------------------------------------

  const addItem = useCallback(
    async (input: NewItemInput) => {
      const item: Item = {
        id: newId(),
        name: input.name.trim(),
        type: input.type,
        unit: input.unit.trim(),
        min: input.type === 'value' ? input.min : null,
        max: input.type === 'value' ? input.max : null,
        source: 'manual',
        healthKey: '',
        enabled: true,
        createdAt: new Date().toISOString(),
        categories: input.categories,
        role: input.role ?? 'either',
        aggregation: input.type === 'value' ? (input.aggregation ?? 'timeWeighted') : 'timeWeighted',
        schedule: input.type === 'timestamp' ? {} : (input.schedule ?? {}),
      }
      const history = input.type === 'timestamp' ? null : (input.history ?? null)
      itemsRef.current = [...itemsRef.current, item]
      setItems(itemsRef.current)
      if (history) {
        const filled = historyEntries(item, history, todayKey())
        if (filled.length > 0) setEntries((prev) => [...prev, ...filled])
      }
      await persist((s) => s.addItem(item, history))
    },
    [persist],
  )

  const updateItem = useCallback(
    async (item: Item) => {
      const prev = itemsRef.current.find((i) => i.id === item.id)
      const nextItems = itemsRef.current.map((i) => (i.id === item.id ? item : i))
      itemsRef.current = nextItems
      setItems(nextItems)

      if (prev && prev.type !== item.type) {
        const today = todayKey()
        const converted = convertEntriesForType(item.id, prev.type, item.type, entriesRef.current)
        const touched = converted.touched.filter(([, date]) => date <= today)
        const { entries: settled, days } = normalizeDays(
          nextItems,
          converted.entries.filter((e) => e.date <= today),
          touched,
          settingsRef.current,
        )
        entriesRef.current = settled
        setEntries(settled)
        await persist(async (s) => {
          await s.updateItem(item)
          if (days.length > 0) await s.saveDays(days, settingsRef.current)
          if (prev.type === 'value' && item.type !== 'value') {
            await s.removeLastColumns(item.id)
          }
        })
        return
      }

      await persist((s) => s.updateItem(item))
    },
    [persist],
  )

  const deleteItem = useCallback(
    async (id: string) => {
      setItems((prev) => prev.filter((i) => i.id !== id))
      setEntries((prev) => prev.filter((e) => e.itemId !== id))
      await persist((s) => s.deleteItem(id))
    },
    [persist],
  )

  // ---- Entries ---------------------------------------------------------------

  /**
   * Applies an entry change. The sheet keeps one row per day, so the touched days
   * are replaced by their sheet form (what a reload would give) and saved as cells.
   */
  const commitEntries = useCallback(
    async (next: Entry[], touchedDays: [string, string][]) => {
      // Future days never exist: not in memory, not on the sheet.
      const today = todayKey()
      const touched = touchedDays.filter(([, date]) => date <= today)
      const { entries: settled, days } = normalizeDays(
        itemsRef.current,
        next.filter((e) => e.date <= today),
        touched,
        settingsRef.current,
      )
      entriesRef.current = settled
      setEntries(settled)
      await persist((s) => s.saveDays(days, settingsRef.current))
    },
    [persist],
  )

  const addEntry = useCallback(
    async (input: NewEntryInput) => {
      const entry: Entry = { id: newId(), ...input, choices: input.choices ?? {} }
      await commitEntries([...entriesRef.current, entry], [dayPair(entry)])
    },
    [commitEntries],
  )

  const updateEntry = useCallback(
    async (entry: Entry) => {
      const old = entriesRef.current.find((e) => e.id === entry.id)
      await commitEntries(
        entriesRef.current.map((e) => (e.id === entry.id ? entry : e)),
        old ? [dayPair(old), dayPair(entry)] : [dayPair(entry)],
      )
    },
    [commitEntries],
  )

  const deleteEntries = useCallback(
    async (ids: string[]) => {
      const drop = new Set(ids)
      const gone = entriesRef.current.filter((e) => drop.has(e.id))
      if (gone.length === 0) return
      await commitEntries(
        entriesRef.current.filter((e) => !drop.has(e.id)),
        gone.map(dayPair),
      )
    },
    [commitEntries],
  )

  const toggleBoolean = useCallback(
    async (itemId: string, date: string, choices?: Record<string, string>) => {
      const existing = entriesRef.current.filter((e) => e.itemId === itemId && e.date === date)
      if (existing.length > 0) {
        await deleteEntries(existing.map((e) => e.id))
      } else {
        const item = itemsRef.current.find((i) => i.id === itemId)
        const sched = item ? scheduledValueForDate(item, date) : null
        await addEntry({
          itemId,
          date,
          timestamp: entryTimestampFor(date),
          value: sched !== null && sched > 0 ? 0 : 1,
          choices,
        })
      }
    },
    [addEntry, deleteEntries],
  )

  const saveSettings = useCallback(
    async (next: Settings) => {
      setSettings(next)
      await persist((s) => s.saveSettings(next))
    },
    [persist],
  )

  // ---- Google Health ---------------------------------------------------------

  const runHealthSync = useCallback(
    async (source: Item[]) => {
    if (!auth.isSignedIn('health')) {
      setHealth((h) => ({ ...h, message: 'Connect Google Health first.' }))
      return
    }
    setHealth((h) => ({ ...h, syncing: true, message: null }))
    try {
      const result = await syncHealthItems(source, settingsRef.current.healthSyncDays)
      const changed = changedEntries(entriesRef.current, result.entries)
      if (changed.length > 0) {
        await commitEntries(mergeEntries(entriesRef.current, changed), changed.map(dayPair))
      }
      setHealth((h) => ({ ...h, syncing: false, lastSync: new Date(), errors: result.errors }))
    } catch (err) {
      setHealth((h) => ({
        ...h,
        syncing: false,
        connected: err instanceof AuthRequiredError ? false : h.connected,
        message: errorMessage(err),
      }))
    }
    },
    [commitEntries],
  )

  const syncHealth = useCallback(() => runHealthSync(itemsRef.current), [runHealthSync])

  const connectHealth = useCallback(async (reconsent = false) => {
    setHealth((h) => ({ ...h, connecting: true, message: null }))
    try {
      await auth.signIn('health', {
        scopes: Object.values(HEALTH_SCOPE_URLS),
        prompt: reconsent ? 'consent' : '',
      })
      const granted = auth.grantedHealthGroups()
      if (granted.length === 0) {
        throw new Error(
          'No Google Health permissions were granted. Allow at least one permission to continue.',
        )
      }
      await getHealthIdentity()
      setHealth((h) => ({ ...h, connected: true, granted, connecting: false }))
      await syncHealth()
    } catch (err) {
      auth.disconnectHealth()
      setHealth((h) => ({
        ...h,
        connected: false,
        connecting: false,
        message: errorMessage(err),
      }))
    }
  }, [syncHealth])

  const disconnectHealth = useCallback(() => {
    auth.disconnectHealth()
    setHealth((h) => ({ ...h, connected: false, granted: [], message: null, errors: {} }))
  }, [])

  /**
   * Turns many Google Health metrics on or off at once: one optimistic state
   * update, one sheet write and (when turning on) one sync for the whole batch.
   */
  const setHealthMetrics = useCallback(
    async (keys: string[], on: boolean) => {
      const toCreate: Item[] = []
      const toUpdate: Item[] = []
      for (const key of new Set(keys)) {
        const metric = HEALTH_METRICS_BY_KEY[key]
        if (!metric) continue
        const existing = itemsRef.current.find((i) => i.source === 'health' && i.healthKey === key)
        if (existing) {
          if (existing.enabled !== on) toUpdate.push({ ...existing, enabled: on })
        } else if (on) {
          toCreate.push({
            id: newId(),
            name: metric.label,
            type: 'value',
            unit: metric.unit,
            min: null,
            max: null,
            source: 'health',
            healthKey: key,
            enabled: true,
            createdAt: new Date().toISOString(),
            categories: [],
            role: 'either',
            aggregation: 'timeWeighted',
            schedule: {},
          })
        }
      }
      if (toCreate.length === 0 && toUpdate.length === 0) return

      const updatedById = new Map(toUpdate.map((i) => [i.id, i]))
      const apply = (list: Item[]) => [...list.map((i) => updatedById.get(i.id) ?? i), ...toCreate]
      const next = apply(itemsRef.current)
      itemsRef.current = next // visible to the sync below before React re-renders
      setItems(apply)

      await persist(async (s) => {
        await s.updateItems(toUpdate)
        if (toCreate.length > 0) await s.addItems(toCreate)
      })
      if (on && auth.isSignedIn('health')) await runHealthSync(next)
    },
    [persist, runHealthSync],
  )

  const setHealthMetric = useCallback(
    (key: string, on: boolean) => setHealthMetrics([key], on),
    [setHealthMetrics],
  )

  const orderedItems = useMemo(() => orderItems(items), [items])

  const value = useMemo<AppContextValue>(
    () => ({
      phase,
      loadingMessage,
      user,
      items: orderedItems,
      entries,
      settings,
      grouped,
      sheetUrl,
      pendingWrites,
      error,
      sessionExpired,
      health,
      clearError: () => setError(null),
      signIn,
      signOut,
      reconnect,
      reload,
      addItem,
      updateItem,
      deleteItem,
      addEntry,
      updateEntry,
      deleteEntries,
      toggleBoolean,
      saveSettings,
      connectHealth,
      disconnectHealth,
      setHealthMetric,
      setHealthMetrics,
      syncHealth,
    }),
    [
      phase,
      loadingMessage,
      user,
      orderedItems,
      entries,
      settings,
      grouped,
      sheetUrl,
      pendingWrites,
      error,
      sessionExpired,
      health,
      signIn,
      signOut,
      reconnect,
      reload,
      addItem,
      updateItem,
      deleteItem,
      addEntry,
      updateEntry,
      deleteEntries,
      toggleBoolean,
      saveSettings,
      connectHealth,
      disconnectHealth,
      setHealthMetric,
      setHealthMetrics,
      syncHealth,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
