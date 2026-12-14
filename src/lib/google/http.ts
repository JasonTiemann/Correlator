import { auth, type AuthService } from './auth'

export class ApiError extends Error {
  readonly status: number
  /** Google's machine-readable reason, e.g. ACCOUNT_NOT_LINKED, SERVICE_DISABLED. */
  readonly reason: string
  readonly service: string

  constructor(status: number, message: string, reason = '', service = '') {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.reason = reason
    this.service = service
  }
}

interface GoogleErrorBody {
  error?: {
    code?: number
    message?: string
    status?: string
    details?: { reason?: string }[]
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface RequestOptions {
  /** Retries for 429/5xx with exponential backoff. */
  retries?: number
}

export async function apiFetch<T>(
  service: AuthService,
  url: string,
  init: { method?: string; body?: unknown } = {},
  opts: RequestOptions = {},
): Promise<T> {
  const maxRetries = opts.retries ?? 3
  let refreshedAuth = false

  for (let attempt = 0; ; attempt++) {
    const token = await auth.getAccessToken(service)
    const res = await fetch(url, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    })

    if (res.ok) {
      if (res.status === 204) return undefined as T
      const text = await res.text()
      return (text ? JSON.parse(text) : undefined) as T
    }

    if (res.status === 401 && !refreshedAuth) {
      refreshedAuth = true
      auth.invalidate(service)
      continue
    }

    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const retryAfter = Number(res.headers.get('Retry-After'))
      const delay = retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt + Math.random() * 250
      await sleep(delay)
      continue
    }

    let message = `${res.status} ${res.statusText}`
    let reason = ''
    try {
      const body = (await res.json()) as GoogleErrorBody
      message = body.error?.message ?? message
      reason = body.error?.details?.find((d) => d.reason)?.reason ?? body.error?.status ?? ''
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, message, reason, service)
  }
}
