# AGENTS.md

Context for AI agents working on Correlator. Read this before changing code.

## What this is

Correlator is a personal tracking PWA: log daily items (yes/no, timestamps, numbers incl. percents), pull in Google Health data, and look for correlations between them. The user's data lives in **their own Google Sheet** (`Correlator Data`, created in their Drive). There is no application database.

Stack: React 19 + TypeScript (strict) + Vite, plain CSS (`src/styles.css`), Vitest, oxlint. One tiny optional Node server (`server/`) with **no dependencies**. The only runtime dependencies are `react` and `react-dom`; keep it that way unless there is a strong reason.

## Commands

| Task | Command |
| --- | --- |
| Dev server (port 5173, proxies `/api` to 3000) | `npm run dev` |
| Auth/static server (port 3000) | `npm run server` (dev) or `npm run build && npm start` |
| Typecheck + production build | `npm run build` |
| Lint | `npm run lint` |
| Tests | `npm test` (`npm run test:watch` for watch mode) |
| Regenerate PWA PNG icons | `npm run icons` |

Before calling work done: `npm run lint`, `npm test` and `npm run build` should all pass. The dev shell on this machine is Windows PowerShell, so use `;` rather than `&&` to chain commands when unsure.

## Architecture

```
src/
  App.tsx, main.tsx        Shell + bottom tab bar (Correlation, History, [+ Track sheet], Items, Settings)
  nav.ts                   PageId / SettingsSection / Navigate types (deep-link into a Settings group)
  types.ts                 Item / Entry / Settings types, defaults, labels (single source of truth)
  components/              One file per page, plus BottomNav, TrackSheet (the "+" logging dialog; there is
                           no Track page), ItemCards, SignInScreen, PwaNotices. HealthPage lives inside
                           Settings > Google Health. CorrelationPage is a placeholder skeleton.
  state/app.ts             AppContext type, useApp(), errorMessage() (turns API errors into human text)
  state/AppContext.tsx     AppProvider: all state + optimistic updates + Sheets persistence + Health sync
  lib/aggregate.ts         Pure: how entries roll up into one number per item per day
  lib/dates.ts             Local-calendar-day helpers (YYYY-MM-DD "date keys")
  lib/healthCatalog.ts     Google Health metric definitions (field extraction, units, scopes)
  lib/pwa.ts               Install / update / online state for the PWA
  lib/google/auth.ts       Google sign-in (GIS browser-only OR server-backed), token handling
  lib/google/http.ts       apiFetch: bearer auth, 401 refresh, 429/5xx backoff, ApiError
  lib/google/sheets.ts     SheetsStore: Drive lookup/creation, Items/Settings rows, serialized writes, legacy migration
  lib/google/dailySheet.ts Pure: the one-row-per-day `Daily` tab (column keys, entry<->cell mapping, write planning)
  lib/google/health.ts     Google Health API fetch + sync (daily rollups, sleep)
server/
  index.mjs                Static file server + `/api/auth/*` (OAuth code flow)
  session.mjs              AES-256-GCM sealed cookies (keyFrom/seal/open/parseCookies/serializeCookie)
public/                    manifest, service worker (sw.js), icons
scripts/generate-icons.mjs Builds PNG icons from the same artwork as favicon.svg
```

### Data model

- **Item** types: `boolean`, `timestamp` (event count per day), `value` (any number, optional min/max/unit; a percent is just a value with min 0, max 100, unit `%`). There is no separate `percent` type: `rowToItem` maps legacy `percent` rows in existing sheets to that 0-100 `%` value item. Source is `manual` or `health`.
- **Entry**: `{ id, itemId, timestamp (ISO), date (local YYYY-MM-DD), value, choices }`.
- **Sub-categories**: an item may have `categories` (`{ name, options[] }`, e.g. Amount: A little / A lot). Each entry stores `choices` (category name -> option); the Track cards show them as one input, defaulting to each category's first option. The item as a whole stays the unit for general correlation, and `lib/categories.ts` (`breakdownsOf` + `filterByBreakdown`, fed into `dailyValue`) yields one per-day series per option. Choices are stored by label, so renaming an option does not rewrite past entries. Health items have none.
- `aggregate.ts` defines the per-day number: boolean -> 1/0, timestamp -> count, value -> time-weighted average from `dayStartHour` (default 8; a single entry is just its value, which is how once-per-day Health values pass through).
- **Date keys are local calendar days**, not UTC. Use `src/lib/dates.ts`; do not derive day keys with `toISOString().slice(0, 10)` except where a UTC offset has been applied deliberately (see `sleepEndDate`).
- Google Sheet tabs: `Items`, `Daily`, `Settings`. `Items` and `Settings` column order is defined by `ITEM_HEADERS` / `SETTINGS_HEADERS` in `sheets.ts`. **Changing columns is a data migration for real users' spreadsheets.** Only append new columns at the end, make `rowTo*` tolerant of old rows, and update `sheets.test.ts`. `Items.categories` is a JSON text cell (empty = none); `SheetsStore.attach` rewrites the Items header row so spreadsheets created before a column existed get its header. Settings are written to the fixed range `Settings!A2:B3`, so adding a setting means updating that range too.
- **The `Daily` tab (all entries live here; layout in `lib/google/dailySheet.ts`)**: one row per calendar day (column A, `YYYY-MM-DD`), one column per item. Row 1 is a readable header, **row 2 is hidden and holds the machine key of each column** (`<itemId>`, `<itemId>@last`, `<itemId>#[["Amount","A lot"],...]`), and days start at row 3. Columns are found by key, never by position, so reordering or inserting columns is safe; deleting an item deletes its columns. Items with sub-categories get a general column (all entries) plus one column per **full combination** of options (capped by `MAX_PERMUTATIONS`). Cell contents: yes/no -> `1`; timestamp -> comma-separated local `HH:mm` times; value -> the day's time-weighted number (Health: the daily value). Every manual value column also has a `@last` column with the ISO instant of its latest reading, which is what lets the next reading be folded into the stored average (old average weighted by time up to that instant, new reading by the time since) without keeping every reading. New items/options append columns on the right and earlier days stay blank unless the creation modal's "Earlier days" fill is used (general column only; value for value items, `0` for yes/no).
- **Only the day's aggregate is stored**, so entries are lossy by design: a value item keeps one synthetic entry per column and day (timestamped at its last reading), timestamps lose seconds, and yes/no entries are stamped at noon. `normalizeDay` produces exactly that form; `AppContext.commitEntries` applies it to every touched day *before* saving, so memory always equals what a reload would give. Do not write cells from un-normalised entries. Known approximation: for a value item with sub-categories, the general column is recomputed from the per-combination readings, and a day mixing no-choice and choice entries keeps only the latter.
- Spreadsheets from before `Daily` have an `Entries` tab (one row per entry). `SheetsStore.attach` migrates it into `Daily` once (only if `Daily` has no days) and renames it `Entries (old)`; `rowToEntry` exists only for that. New spreadsheets never create `Entries`.

### State and persistence pattern

`AppProvider` updates React state **optimistically**, then calls `persist(job)` to write to Sheets in the background. On failure it shows an error and reloads the sheet as the source of truth. `SheetsStore` serializes all writes through a queue (rapid taps must not interleave row lookups and edits). Keep new mutations following this pattern, and use batch operations (`updateItems`, `saveDays`, ...) when touching many rows to avoid Sheets rate limits. Entry changes never write rows directly: they go through `commitEntries` -> `SheetsStore.saveDays`, which re-reads the tab's key row and day column on every write, appends any missing columns/days and sorts when a day lands out of order.

Health entries use deterministic ids (`h-<itemId>-<date>`), which `entriesFromDay` reproduces on load, so re-syncing compares and overwrites rather than duplicating; only changed values are written.

### Authentication (important and subtle)

Two independent grants, `core` and `health`:

- `core`: `openid email profile` + `drive.file` (app-created files only; non-sensitive). Needed to find/create the spreadsheet.
- `health`: Google Health read scopes, requested only when the user opts in.

Two modes, chosen at runtime by `detectBackend()` (`GET api/auth/config`):

1. **Server mode** (`server/index.mjs` with `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` >= 32 chars): authorization-code flow, refresh token in an encrypted HttpOnly cookie, **14-day sliding session**; browser gets 1-hour access tokens from `POST /api/auth/token`. The server stores nothing and never sees sheet data.
2. **Browser-only mode** (static hosting, only `VITE_GOOGLE_CLIENT_ID`): Google Identity Services token model, about 1 hour per sign-in, tokens in memory + `localStorage`.

Rules learned the hard way:

- **Health scopes must never be requested together with other scopes**; Google rejects the combination. That is why `include_granted_scopes: false` is set in GIS and why `core` and `health` are separate grants. Do not "simplify" this.
- Do **not** call GIS `revoke` on sign-out: it revokes the whole grant and forces a fresh consent screen next time. Sign-out just forgets tokens (and clears server cookies).
- Google only returns a refresh token on first consent, so the server retries once with `prompt=consent` when it is missing (see `authCallback`).
- The mutating auth endpoints (`token`, `logout`) require the `X-Requested-With: Correlator` header (CSRF guard). Post-login redirects go through `safeReturn()` (same-site relative paths only). Cookies are `HttpOnly; SameSite=Lax`, `Secure` on https, scoped to `/api/auth`.
- The OAuth client secret must never reach browser code. Only `VITE_*` variables are exposed to the client.
- Never log or persist access/refresh tokens beyond what `auth.ts` and the cookie already do.

Env vars are documented in `.env.example`. `.env` is git-ignored; never commit secrets. Create an OAuth client of type "Web application"; redirect URI is `<origin>/api/auth/callback`.

### PWA / service worker

- `public/sw.js` contains placeholders (`__BUILD_ID__`, `/*__PRECACHE__*/`) that `vite.config.ts` fills in at build time. **Do not replace them by hand or commit a filled-in version.**
- The worker caches only same-origin static files and never intercepts cross-origin requests (Google APIs) or `/api/` paths. Keep it that way: user data must not enter the browser cache.
- New versions wait until the user taps "Update available" (no automatic `skipWaiting`).
- The worker is only registered in production builds. Test PWA behaviour with `npm run build && npm run preview`.
- Vite `base` is `'./'` so the app can be hosted from any path; use relative URLs (`new URL('api/auth/...', document.baseURI)`), not root-absolute ones, for anything that must survive subpath hosting.

### Google Health API notes

- Metrics are defined in `healthCatalog.ts` (field paths, unit, scope group, `maxRangeDays`). Most use `dataPoints:dailyRollUp`; **sleep only supports `list`** and is aggregated client-side by the day the user woke up.
- int64 values arrive as JSON strings; use `toNumber`. Durations are strings like `"3600s"`; use `durationSeconds`.
- Requests are chunked to the metric's `maxRangeDays` and paginated; sync runs with a small concurrency limit (3). An `AuthRequiredError` aborts the whole sync; other errors are recorded per item.

## Conventions and preferences

These are inferred from the existing code; match them.

- **Formatting**: no semicolons, single quotes, 2-space indent, trailing commas, ~100 column soft limit. Numeric separators for big numbers (`60_000`).
- **TypeScript**: strict. `verbatimModuleSyntax` is on, so use `import type` for type-only imports. `erasableSyntaxOnly` is on, so **no `enum`, `namespace` or constructor parameter properties** (use plain fields, as in `ApiError`). `noUnusedLocals` / `noUnusedParameters` are on. Prefer union types and `Record<...>` over enums.
- **React**: function components and hooks only; state is shared through `useApp()` rather than prop-drilling or extra libraries. Hooks must obey `rules-of-hooks` (lint error). Components are exported from their own file. Handle promises from event handlers with `void`. Interactive elements are real `<button>`s with accessible labels; status text uses `aria-live` / `role="alert"`.
- **Styling**: single hand-written stylesheet, no CSS framework. Brand colour is indigo `#4f46e5`. Mobile-first and touch-friendly, because it is used as an installed phone app.
- **Comments**: sparse, and explain *why* (a Google quirk, a pitfall, a design decision), not what. Keep that style; preserve existing explanatory comments when editing nearby code.
- **Pure logic goes in `src/lib/` with unit tests** (`aggregate`, row mapping in `sheets`, Health parsing in `health`, `session` in the server). Side-effecting code stays thin around it. Tests sit next to the file as `*.test.ts` / `*.test.mjs`.
- **Errors shown to users must be actionable**; extend `errorMessage()` in `state/app.ts` rather than surfacing raw API text where a clearer message is possible.
- **Privacy first**: the user's data stays in their own Google account. No analytics, no third-party trackers, no storing user data on the server. Request the minimum scopes (note `drive.file`, not full Drive).
- Keep dependencies minimal. Server code is plain Node ESM (`.mjs`) using only built-ins (`process.loadEnvFile`, global `fetch`), with no framework.

## Testing guidance

- Add or update tests for any change to aggregation, row mapping, Health parsing/date handling or session sealing. Run `npm test`.
- Existing tests cover `src/lib/aggregate.test.ts`, `src/lib/google/sheets.test.ts`, `src/lib/google/dailySheet.test.ts`, `src/lib/google/health.test.ts` and `server/session.test.mjs`. UI components currently have no automated tests, so verify UI changes by running the app.
- Real Google sign-in cannot be exercised by automated tests; call out in your summary anything you could not verify end to end.

## Git and housekeeping

- `dist/`, `node_modules/` and `.env` are git-ignored.
- Keep commits small and descriptively named (history so far uses short imperative messages, e.g. "Add `noValidate` to ValueCard form").
- Do not create extra documentation files unless asked; update this file when you change architecture, conventions or gotchas that future agents need to know.
