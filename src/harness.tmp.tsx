import { StrictMode, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { CorrelationPage } from './components/CorrelationPage'
import { AppContext, type AppContextValue } from './state/app'
import { addDays } from './lib/dates'
import { seededRandom } from './lib/stats'
import { DEFAULT_SETTINGS, type Entry, type Item, type Settings } from './types'

const item = (o: Partial<Item> & { id: string; name: string }): Item => ({
  type: 'value', unit: '', min: null, max: null, source: 'manual', healthKey: '', enabled: true,
  createdAt: '2026-01-01T00:00:00Z', categories: [], role: 'either', aggregation: 'timeWeighted',
  schedule: {}, ...o,
})
const items: Item[] = [
  item({ id: 'coffee', name: 'Coffee', type: 'timestamp' }),
  item({ id: 'sleep', name: 'Sleep score', source: 'health' }),
  item({ id: 'ex', name: 'Exercise', type: 'boolean' }),
  item({ id: 'mood', name: 'Mood', min: 1, max: 10 }),
  item({ id: 'late', name: 'Late night', type: 'boolean' }),
  item({ id: 'water', name: 'Glasses of water' }),
  item({ id: 'steps', name: 'A very long item name here' }),
]
function build(): Entry[] {
  const rand = seededRandom(7)
  const out: Entry[] = []
  let n = 0
  const push = (itemId: string, date: string, value: number | null) =>
    out.push({ id: `e${n++}`, itemId, date, timestamp: `${date}T12:00:00`, value, choices: {} })
  let lastCoffee = 0
  for (let i = 0; i < 60; i++) {
    const date = addDays('2026-10-01', i)
    const cups = Math.floor(rand() * 4)
    for (let k = 0; k < cups; k++) push('coffee', date, null)
    push('sleep', date, Math.round(90 - lastCoffee * 6 + rand() * 5))
    lastCoffee = cups
    const ex = rand() < 0.45
    push('ex', date, ex ? 1 : 0)
    push('mood', date, Math.round((ex ? 7 : 5) + rand() * 2))
    push('late', date, rand() < 0.35 ? 1 : 0)
    push('water', date, rand() * 8)
    push('steps', date, rand() * 100)
  }
  return out
}
function Harness() {
  const entries = useMemo(build, [])
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const value = { phase: 'ready', items, entries, settings, saveSettings: async (s: Settings) => setSettings(s) } as unknown as AppContextValue
  return (
    <AppContext.Provider value={value}>
      <main style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
        <CorrelationPage onNavigate={() => {}} />
      </main>
    </AppContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<StrictMode><Harness /></StrictMode>)
