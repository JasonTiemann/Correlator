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

const CLIENT_ID_KEY = 'correlator.googleClientId'
const HINT_KEY = 'correlator.loginHint'

export function getClientId(): string {
  const stored = localStorage.getItem(CLIENT_ID_KEY)?.trim()
  if (stored) return stored
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? ''
}

export function setClientId(id: string): void {
  const trimmed = id.trim()
  if (trimmed) localStorage.setItem(CLIENT_ID_KEY, trimmed)
  else localStorage.removeItem(CLIENT_ID_KEY)
}

export function getLoginHint(): string {
  return localStorage.getItem(HINT_KEY) ?? ''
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
  private tokens: Record<AuthService, TokenState | null> = { core: null, health: null }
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
    opts: { prompt?: '' | 'consent' | 'select_account'; scopes?: string[] } = {},
  ): Promise<TokenState> {
    const existing = this.inflight[service]
    if (existing) return existing
    const p = this.request(service, opts).finally(() => {
      delete this.inflight[service]
    })
    this.inflight[service] = p
    return p
  }

  private async request(
    service: AuthService,
    opts: { prompt?: '' | 'consent' | 'select_account'; scopes?: string[] },
  ): Promise<TokenState> {
    const clientId = getClientId()
    if (!clientId) throw new Error('Add your Google OAuth client ID in Settings first.')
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
          this.tokens[service] = state
          this.emit()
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
    if (!t) throw new AuthRequiredError(service)
    try {
      return (await this.signIn(service, { prompt: '' })).accessToken
    } catch {
      this.tokens[service] = null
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
    this.emit()
  }

  /** Stops using the health grant in this session. */
  disconnectHealth() {
    this.tokens.health = null
    this.emit()
  }
}

export const auth = new Authenticator()
