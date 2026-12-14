import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { groupEntriesByItemAndDate } from '../lib/aggregate'
import { newId, todayKey } from '../lib/dates'
import { auth, AuthRequiredError, HEALTH_SCOPE_URLS } from '../lib/google/auth'
import { changedEntries, getHealthIdentity, syncHealthItems } from '../lib/google/health'
import { apiFetch } from '../lib/google/http'
import { SheetsStore } from '../lib/google/sheets'
import { HEALTH_METRICS_BY_KEY } from '../lib/healthCatalog'
import { DEFAULT_SETTINGS, type Entry, type Item, type Settings } from '../types'
import {
  AppContext,
  errorMessage,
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

function entryTimestampFor(date: string): string {
  // Entries for today use "now"; for other days we use noon so ordering is sensible.
  if (date === todayKey()) return new Date().toISOString()
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d, 12, 0, 0, 0).toISOString()
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('signed-out')
  const [loadingMessage, setLoadingMessage] = useState('')
  const [user, setUser] = useState<UserInfo | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [sheetUrl, setSheetUrl] = useState<string | null>(null)
  const [pendingWrites, setPendingWrites] = useState(0)
  const [error, setError] = useState<string | null>(null)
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
        connected: h.connected && auth.isSignedIn('health'),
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

  const signIn = useCallback(async () => {
    setError(null)
    setPhase('loading')
    try {
      setLoadingMessage('Signing in with Google…')
      await auth.signIn('core')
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
      setPhase('ready')
    } catch (err) {
      setPhase('signed-out')
      handleFailure(err)
    }
  }, [handleFailure, load])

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
      }
      setItems((prev) => [...prev, item])
      await persist((s) => s.addItem(item))
    },
    [persist],
  )

  const updateItem = useCallback(
    async (item: Item) => {
      setItems((prev) => prev.map((i) => (i.id === item.id ? item : i)))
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

  const addEntry = useCallback(
    async (input: NewEntryInput) => {
      const entry: Entry = { id: newId(), ...input }
      setEntries((prev) => [...prev, entry])
      await persist((s) => s.addEntries([entry]))
    },
    [persist],
  )

  const updateEntry = useCallback(
    async (entry: Entry) => {
      setEntries((prev) => prev.map((e) => (e.id === entry.id ? entry : e)))
      await persist((s) => s.updateEntry(entry))
    },
    [persist],
  )

  const deleteEntries = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return
      const drop = new Set(ids)
      setEntries((prev) => prev.filter((e) => !drop.has(e.id)))
      await persist((s) => s.deleteEntries(ids))
    },
    [persist],
  )

  const toggleBoolean = useCallback(
    async (itemId: string, date: string) => {
      const existing = entriesRef.current.filter((e) => e.itemId === itemId && e.date === date)
      if (existing.length > 0) {
        await deleteEntries(existing.map((e) => e.id))
      } else {
        await addEntry({ itemId, date, timestamp: entryTimestampFor(date), value: 1 })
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
        setEntries((prev) => mergeEntries(prev, changed))
        await persist((s) => s.upsertEntries(changed))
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
    [persist],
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

  const setHealthMetric = useCallback(
    async (key: string, on: boolean) => {
      const metric = HEALTH_METRICS_BY_KEY[key]
      if (!metric) return
      const existing = itemsRef.current.find((i) => i.source === 'health' && i.healthKey === key)
      let next = itemsRef.current
      if (existing) {
        if (existing.enabled === on) return
        const updated = { ...existing, enabled: on }
        next = next.map((i) => (i.id === existing.id ? updated : i))
        itemsRef.current = next
        await updateItem(updated)
      } else if (on) {
        const item: Item = {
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
        }
        next = [...next, item]
        itemsRef.current = next
        setItems((prev) => [...prev, item])
        await persist((s) => s.addItem(item))
      }
      if (on && auth.isSignedIn('health')) await runHealthSync(next)
    },
    [persist, runHealthSync, updateItem],
  )

  const value = useMemo<AppContextValue>(
    () => ({
      phase,
      loadingMessage,
      user,
      items,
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
      syncHealth,
    }),
    [
      phase,
      loadingMessage,
      user,
      items,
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
      syncHealth,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
