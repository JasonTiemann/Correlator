/**
 * Browser-only Google OAuth using Google Identity Services (token model).
 *
 * There is no backend, so access tokens live in memory only and last about an
 * hour. Two independent grants are tracked:
 *  - "core":   Drive (app-created files only) so we can create/find the
 *              Sheets database. Requested at sign-in.
 *  - "health": Google Health read scopes. Requested only when the user opts in.
 */

export type AuthService = 'core' | 'health'

export const CORE_SCOPES = [
  'openid',
  'email',
  'profile',
  // Non-sensitive: lets the app see only files it created itself.
  'https://www.googleapis.com/auth/drive.file',
]

const HEALTH_SCOPE_BASE = 'https://www.googleapis.com/auth/googlehealth.'

export type HealthScopeGroup = 'activity' | 'metrics' | 'nutrition' | 'sleep'

export const HEALTH_SCOPE_URLS: Record<HealthScopeGroup, string> = {
  activity: `${HEALTH_SCOPE_BASE}activity_and_fitness.readonly`,
  metrics: `${HEALTH_SCOPE_BASE}health_metrics_and_measurements.readonly`,
  nutrition: `${HEALTH_SCOPE_BASE}nutrition.readonly`,
  sleep: `${HEALTH_SCOPE_BASE}sleep.readonly`,
}

export const HEALTH_SCOPE_LABELS: Record<HealthScopeGroup, string> = {
  activity: 'Activity & fitness',
  metrics: 'Health metrics & measurements',
  nutrition: 'Nutrition & hydration',
  sleep: 'Sleep',
}

export interface TokenState {
  accessToken: string
  /** Epoch ms. */
  expiresAt: number
  scopes: string[]
}

export class AuthRequiredError extends Error {
  readonly service: AuthService
  constructor(service: AuthService, message = 'Sign-in required') {
    super(message)
    this.name = 'AuthRequiredError'
    this.service = service
  }
}

// ---- Minimal typings for the parts of GIS we use -------------------------

interface GisTokenResponse {
  access_token?: string
  expires_in?: number | string
  scope?: string
  error?: string
  error_description?: string
}

interface GisTokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void
}

interface GisOauth2 {
  initTokenClient(config: {
    client_id: string
    scope: string
    prompt?: string
    include_granted_scopes?: boolean
    login_hint?: string
    callback: (resp: GisTokenResponse) => void
    error_callback?: (err: { type?: string; message?: string }) => void
  }): GisTokenClient
  revoke(token: string, done?: () => void): void
}

declare global {
  interface Window {
    google?: { accounts: { oauth2: GisOauth2 } }
  }
}

const HINT_KEY = 'correlator.loginHint'
const TOKENS_KEY = 'correlator.tokens'
/** Set while the user is signed in; lets us silently restore the session after a refresh. */
const SESSION_KEY = 'correlator.hasSession'
const HEALTH_SESSION_KEY = 'correlator.hasHealthSession'
const HEALTH_SCOPES_KEY = 'correlator.healthScopes'

type Prompt = '' | 'none' | 'consent' | 'select_account'

/** Message from a failed server-side sign-in (`?auth_error=…`), if we were just redirected back. */
export let redirectAuthError = ''

// Returning from the server sign-in flow: remember the session and tidy the URL.
if (typeof location !== 'undefined') {
  const params = new URLSearchParams(location.search)
  if (params.has('auth') || params.has('auth_error')) {
    if (params.get('auth') === 'ok') localStorage.setItem(SESSION_KEY, '1')
    const err = params.get('auth_error')
    if (err) {
      redirectAuthError =
        err === 'access_denied'
          ? 'Google sign-in was cancelled.'
          : err === 'no_refresh_token'
            ? 'Google did not allow a long-lived sign-in. Remove Correlator from your Google Account permissions and try again.'
            : `Google sign-in failed (${err}). Try again.`
    }
    params.delete('auth')
    params.delete('auth_error')
    const query = params.toString()
    history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`)
  }
}

function loadStoredTokens(): Record<AuthService, TokenState | null> {
  const empty: Record<AuthService, TokenState | null> = { core: null, health: null }
  try {
    const raw = localStorage.getItem(TOKENS_KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Partial<Record<AuthService, TokenState | null>>
    for (const service of ['core', 'health'] as const) {
      const t = parsed[service]
      if (
        t &&
        typeof t.accessToken === 'string' &&
        typeof t.expiresAt === 'number' &&
        Array.isArray(t.scopes) &&
        t.expiresAt - Date.now() > 60_000
      ) {
        empty[service] = t
      }
    }
  } catch {
    /* corrupt or unavailable storage: start signed out */
  }
  return empty
}

export function getClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? ''
}

export function getLoginHint(): string {
  return localStorage.getItem(HINT_KEY) ?? ''
}

// ---- Optional server (long-lived sessions) -----------------------------------
//
// When the app is served by `server/index.mjs` with Google credentials
// configured, sign-in uses the authorization-code flow: the server keeps an
// encrypted refresh token in an HttpOnly cookie (14 days, sliding) and hands the
// browser fresh one-hour access tokens. Without it (e.g. plain static hosting),
// we fall back to browser-only Google Identity Services.

interface BackendConfig {
  enabled: boolean
  clientId?: string
}

const apiUrl = (path: string) => new URL(`api/auth/${path}`, document.baseURI).href

let backendPromise: Promise<BackendConfig | null> | null = null

function detectBackend(): Promise<BackendConfig | null> {
  backendPromise ??= (async () => {
    try {
      const res = await fetch(apiUrl('config'), {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        signal: AbortSignal.timeout(5000),
      })
      if (!(res.headers.get('content-type') ?? '').includes('json')) return null // static host / dev server
      if (!res.ok) return null
      const config = (await res.json()) as BackendConfig
      return config.enabled ? config : null
    } catch {
      // Offline or slow: don't cache, so the next attempt can detect it properly.
      backendPromise = null
      return null
    }
  })()
  return backendPromise
}

async function backendPost(path: string, body: unknown): Promise<Response> {
  return fetch(apiUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Correlator' },
    credentials: 'same-origin',
    body: JSON.stringify(body),
    keepalive: true,
  })
}

let gisPromise: Promise<GisOauth2> | null = null

function loadGis(): Promise<GisOauth2> {
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google.accounts.oauth2)
  if (!gisPromise) {
    gisPromise = new Promise<GisOauth2>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.onload = () => {
        if (window.google?.accounts?.oauth2) resolve(window.google.accounts.oauth2)
        else reject(new Error('Google Identity Services failed to initialise'))
      }
      script.onerror = () => {
        gisPromise = null
        reject(new Error('Could not load Google Identity Services. Check your connection.'))
      }
      document.head.appendChild(script)
    })
  }
  return gisPromise
}

type Listener = () => void

class Authenticator {
  // Restored from localStorage so a refresh within the token lifetime needs no re-auth.
  private tokens: Record<AuthService, TokenState | null> = loadStoredTokens()
  private listeners = new Set<Listener>()
  private inflight: Partial<Record<AuthService, Promise<TokenState>>> = {}
  private healthScopeRequest: string[] = Object.values(HEALTH_SCOPE_URLS)

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit() {
    this.listeners.forEach((fn) => fn())
  }

  private persistTokens() {
    try {
      localStorage.setItem(TOKENS_KEY, JSON.stringify(this.tokens))
    } catch {
      /* storage unavailable: session just won't survive a refresh */
    }
  }

  /** True if the user was signed in before this page load (tokens may have expired). */
  hasSession(): boolean {
    return localStorage.getItem(SESSION_KEY) === '1'
  }

  private hasHealthSession(): boolean {
    return localStorage.getItem(HEALTH_SESSION_KEY) === '1'
  }

  private storedHealthScopes(): string[] | undefined {
    try {
      const raw = localStorage.getItem(HEALTH_SCOPES_KEY)
      if (!raw) return undefined
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.every((s) => typeof s === 'string') && parsed.length > 0) {
        return parsed
      }
    } catch {
      /* ignore */
    }
    return undefined
  }

  getToken(service: AuthService): TokenState | null {
    return this.tokens[service]
  }

  isSignedIn(service: AuthService): boolean {
    const t = this.tokens[service]
    return !!t && t.expiresAt > Date.now()
  }

  /** Health scope groups the user actually granted. */
  grantedHealthGroups(): HealthScopeGroup[] {
    const scopes = this.tokens.health?.scopes ?? []
    return (Object.keys(HEALTH_SCOPE_URLS) as HealthScopeGroup[]).filter((g) =>
      scopes.includes(HEALTH_SCOPE_URLS[g]),
    )
  }

  /** Interactive (or silent when already consented) token request. */
  async signIn(
    service: AuthService,
    opts: { prompt?: Prompt; scopes?: string[] } = {},
  ): Promise<TokenState> {
    const existing = this.inflight[service]
    if (existing) return existing
    const p = this.request(service, opts).finally(() => {
      delete this.inflight[service]
    })
    this.inflight[service] = p
    return p
  }

  /** Re-attaches a previously connected Google Health grant (server or silent GIS). */
  async restoreHealth(): Promise<boolean> {
    if (this.isSignedIn('health')) return true
    if (await detectBackend()) {
      try {
        return (await this.refreshViaBackend('health')) !== null
      } catch {
        return false
      }
    }
    if (!this.hasHealthSession()) return false
    try {
      await this.signIn('health', { prompt: 'none', scopes: this.storedHealthScopes() })
      return true
    } catch {
      return false
    }
  }

  private setToken(service: AuthService, state: TokenState) {
    this.tokens[service] = state
    if (service === 'core') localStorage.setItem(SESSION_KEY, '1')
    if (service === 'health') {
      localStorage.setItem(HEALTH_SESSION_KEY, '1')
      if (state.scopes.length > 0) {
        localStorage.setItem(HEALTH_SCOPES_KEY, JSON.stringify(state.scopes))
      }
    }
    this.persistTokens()
    this.emit()
  }

  /** Exchanges the 14-day session cookie for a fresh access token; null if there is no session. */
  private async refreshViaBackend(service: AuthService): Promise<TokenState | null> {
    const res = await backendPost('token', { service })
    if (res.status === 401) return null
    if (!res.ok) throw new Error('Could not refresh your Google session. Try again.')
    const body = (await res.json()) as { accessToken: string; expiresIn: number; scopes: string[] }
    const state: TokenState = {
      accessToken: body.accessToken,
      expiresAt: Date.now() + body.expiresIn * 1000,
      scopes: body.scopes,
    }
    this.setToken(service, state)
    return state
  }

  private async requestViaBackend(
    service: AuthService,
    opts: { prompt?: Prompt; scopes?: string[] },
  ): Promise<TokenState> {
    if (opts.prompt !== 'consent') {
      const refreshed = await this.refreshViaBackend(service)
      if (refreshed) return refreshed
    }
    if (opts.prompt === 'none') throw new AuthRequiredError(service)

    // No usable session: full-page trip through Google, which comes back signed in.
    const query = new URLSearchParams({
      service,
      return: `${location.pathname}${location.search}`,
    })
    if (service === 'health') {
      query.set('scopes', (opts.scopes ?? this.healthScopeRequest).join(' '))
    }
    if (opts.prompt === 'consent') query.set('force', '1')
    const hint = getLoginHint()
    if (hint) query.set('hint', hint)
    location.assign(`${apiUrl('start')}?${query}`)
    return new Promise<TokenState>(() => {}) // the page is navigating away
  }

  private async request(
    service: AuthService,
    opts: { prompt?: Prompt; scopes?: string[] },
  ): Promise<TokenState> {
    if (await detectBackend()) return this.requestViaBackend(service, opts)

    const clientId = getClientId()
    if (!clientId) throw new Error('Google OAuth client ID is not configured (set VITE_GOOGLE_CLIENT_ID).')
    const oauth2 = await loadGis()
    const scopes =
      opts.scopes ?? (service === 'core' ? CORE_SCOPES : this.healthScopeRequest)
    if (service === 'health' && opts.scopes) this.healthScopeRequest = opts.scopes

    return new Promise<TokenState>((resolve, reject) => {
      const hint = getLoginHint()
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: scopes.join(' '),
        prompt: opts.prompt ?? '',
        // GIS defaults this to true, which unions every scope the user ever granted this client
        // (Drive, profile, ...) into the request. Google rejects health scopes combined with other
        // scopes ("scopes that cannot be requested together"), so keep each grant separate.
        include_granted_scopes: false,
        ...(hint ? { login_hint: hint } : {}),
        callback: (resp) => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error_description || resp.error || 'Google sign-in failed'))
            return
          }
          const state: TokenState = {
            accessToken: resp.access_token,
            expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000,
            scopes: (resp.scope ?? '').split(' ').filter(Boolean),
          }
          this.setToken(service, state)
          resolve(state)
        },
        error_callback: (err) => {
          const kind = err.type ?? 'unknown'
          reject(
            new Error(
              kind === 'popup_closed'
                ? 'The Google sign-in window was closed before finishing.'
                : kind === 'popup_failed_to_open'
                  ? 'The browser blocked the Google sign-in popup. Allow popups and try again.'
                  : err.message || 'Google sign-in failed',
            ),
          )
        },
      })
      client.requestAccessToken()
    })
  }

  /** Returns a valid access token, refreshing silently if close to expiry. */
  async getAccessToken(service: AuthService): Promise<string> {
    const t = this.tokens[service]
    if (t && t.expiresAt - Date.now() > 60_000) return t.accessToken
    if (!t && !(service === 'health' && this.hasHealthSession())) {
      throw new AuthRequiredError(service)
    }
    try {
      const opts =
        service === 'health'
          ? { prompt: 'none' as const, scopes: this.storedHealthScopes() }
          : { prompt: 'none' as const }
      return (await this.signIn(service, opts)).accessToken
    } catch {
      this.tokens[service] = null
      this.persistTokens()
      this.emit()
      throw new AuthRequiredError(service, 'Your Google session expired. Sign in again.')
    }
  }

  invalidate(service: AuthService) {
    const t = this.tokens[service]
    if (t) this.tokens[service] = { ...t, expiresAt: 0 }
  }

  rememberUser(email: string) {
    if (email) localStorage.setItem(HINT_KEY, email)
  }

  /**
   * Forgets every token held in memory. We deliberately do not call GIS
   * `revoke`: it revokes the app's whole grant (all scopes), which would force
   * a fresh consent screen on the next sign-in. Users can remove the app's
   * access any time from their Google Account permissions page.
   */
  signOut() {
    this.tokens = { core: null, health: null }
    localStorage.removeItem(HINT_KEY)
    localStorage.removeItem(SESSION_KEY)
    localStorage.removeItem(HEALTH_SESSION_KEY)
    localStorage.removeItem(HEALTH_SCOPES_KEY)
    localStorage.removeItem(TOKENS_KEY)
    this.forgetOnServer()
    this.emit()
  }

  /** Stops using the health grant in this session. */
  disconnectHealth() {
    this.tokens.health = null
    localStorage.removeItem(HEALTH_SESSION_KEY)
    localStorage.removeItem(HEALTH_SCOPES_KEY)
    this.persistTokens()
    this.forgetOnServer('health')
    this.emit()
  }

  /** Clears the 14-day session cookie(s) when a server is in use. */
  private forgetOnServer(service?: AuthService) {
    void detectBackend().then((backend) => {
      if (backend) return backendPost('logout', { service }).catch(() => {})
    })
  }
}

export const auth = new Authenticator()
