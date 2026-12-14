/**
 * Correlator server: serves the built app and keeps people signed in for up to
 * 14 days using Google's authorization-code flow.
 *
 * Why a server at all: Google only issues long-lived refresh tokens to
 * confidential clients, and that needs the OAuth client secret, which can never
 * ship in browser code. The refresh token is stored encrypted in an HttpOnly
 * cookie (the server keeps no database and never sees your sheet data); the
 * browser asks `/api/auth/token` for a fresh one-hour access token as needed.
 *
 * Environment:
 *   GOOGLE_CLIENT_ID      OAuth client (type "Web application")
 *   GOOGLE_CLIENT_SECRET  that client's secret
 *   SESSION_SECRET        32+ random characters used to encrypt cookies
 *   PUBLIC_URL            optional, e.g. https://correlator.example.com
 *   PORT                  optional, default 3000
 * Without the three required values the auth API reports "disabled" and the app
 * falls back to browser-only sign-in (about one hour per sign-in).
 */
import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keyFrom, open, parseCookies, seal, serializeCookie } from './session.mjs'

try {
  process.loadEnvFile()
} catch {
  /* no .env file: use the real environment */
}

const env = process.env
const CLIENT_ID = (env.GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID || '').trim()
const CLIENT_SECRET = (env.GOOGLE_CLIENT_SECRET || '').trim()
const SESSION_SECRET = (env.SESSION_SECRET || '').trim()
const PUBLIC_URL = (env.PUBLIC_URL || '').trim().replace(/\/+$/, '')
const PORT = Number(env.PORT) || 3000

const ENABLED = !!CLIENT_ID && !!CLIENT_SECRET && SESSION_SECRET.length >= 32
const KEY = ENABLED ? keyFrom(SESSION_SECRET) : null

const SESSION_MS = 14 * 24 * 60 * 60 * 1000
const STATE_MS = 10 * 60 * 1000
const SERVICES = ['core', 'health']

const CORE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.file',
]
const HEALTH_SCOPE_PREFIX = 'https://www.googleapis.com/auth/googlehealth.'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist')

// ---- helpers -----------------------------------------------------------------

function originOf(req) {
  if (PUBLIC_URL) return PUBLIC_URL
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim()
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`)
  return `${proto}://${host.split(',')[0].trim()}`
}

const isSecure = (req) => originOf(req).startsWith('https://')

function json(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(JSON.stringify(body))
}

function redirect(res, location, cookies = []) {
  res.writeHead(302, {
    Location: location,
    'Cache-Control': 'no-store',
    ...(cookies.length ? { 'Set-Cookie': cookies } : {}),
  })
  res.end()
}

/** Only same-site relative paths are allowed as a post-login destination. */
function safeReturn(value) {
  const v = typeof value === 'string' ? value : '/'
  return v.startsWith('/') && !v.startsWith('//') && !v.includes('\\') ? v : '/'
}

function withParam(path, key, value) {
  const url = new URL(path, 'http://x')
  url.searchParams.set(key, value)
  return `${url.pathname}${url.search}${url.hash}`
}

function sessionCookie(req, service, payload) {
  return serializeCookie(`corr_${service}`, seal(payload, KEY, SESSION_MS), {
    maxAgeSec: SESSION_MS / 1000,
    secure: isSecure(req),
  })
}

function clearCookie(req, name) {
  return serializeCookie(name, '', { maxAgeSec: 0, secure: isSecure(req) })
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 8192) throw new Error('Body too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? JSON.parse(text) : {}
}

async function googleToken(params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      ...params,
    }),
  })
  const body = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, body }
}

function sameString(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}

// ---- auth routes ---------------------------------------------------------------

function authStart(req, res, url) {
  const service = url.searchParams.get('service')
  if (!SERVICES.includes(service)) return json(res, 400, { error: 'bad_service' })

  let scopes = CORE_SCOPES
  if (service === 'health') {
    scopes = (url.searchParams.get('scopes') || '')
      .split(/[ ,]+/)
      .filter((s) => s.startsWith(HEALTH_SCOPE_PREFIX))
    if (scopes.length === 0) return json(res, 400, { error: 'no_scopes' })
  }

  const force = url.searchParams.get('force') === '1'
  const returnTo = safeReturn(url.searchParams.get('return'))
  const nonce = randomBytes(16).toString('base64url')
  const state = seal({ service, force, returnTo, nonce, scopes }, KEY, STATE_MS)

  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  auth.searchParams.set('client_id', CLIENT_ID)
  auth.searchParams.set('redirect_uri', `${originOf(req)}/api/auth/callback`)
  auth.searchParams.set('response_type', 'code')
  auth.searchParams.set('scope', scopes.join(' '))
  auth.searchParams.set('access_type', 'offline')
  auth.searchParams.set('state', state)
  // Google only returns a refresh token on first consent, so we ask again when it's missing.
  if (force) auth.searchParams.set('prompt', 'consent')
  const hint = url.searchParams.get('hint')
  if (hint) auth.searchParams.set('login_hint', hint)

  redirect(res, auth.href, [
    serializeCookie('corr_state', nonce, { maxAgeSec: STATE_MS / 1000, secure: isSecure(req) }),
  ])
}

async function authCallback(req, res, url) {
  const cookies = parseCookies(req.headers.cookie)
  const state = open(url.searchParams.get('state') ?? '', KEY)
  const clearState = clearCookie(req, 'corr_state')

  if (!state || !cookies.corr_state || !sameString(state.nonce, cookies.corr_state)) {
    return redirect(res, '/?auth_error=state', [clearState])
  }
  const back = (error) => redirect(res, withParam(state.returnTo, 'auth_error', error), [clearState])

  const error = url.searchParams.get('error')
  if (error) return back(error)
  const code = url.searchParams.get('code')
  if (!code) return back('missing_code')

  const result = await googleToken({
    code,
    grant_type: 'authorization_code',
    redirect_uri: `${originOf(req)}/api/auth/callback`,
  })
  if (!result.ok) return back('exchange_failed')

  const refreshToken = result.body.refresh_token
  if (!refreshToken) {
    if (state.force) return back('no_refresh_token')
    // Already consented before: bounce through the consent screen once to get one.
    const retry = new URLSearchParams({
      service: state.service,
      force: '1',
      return: state.returnTo,
      scopes: state.scopes.join(' '),
    })
    return redirect(res, `/api/auth/start?${retry}`, [clearState])
  }

  const scopes = String(result.body.scope || state.scopes.join(' ')).split(' ').filter(Boolean)
  redirect(res, withParam(state.returnTo, 'auth', 'ok'), [
    clearState,
    sessionCookie(req, state.service, { rt: refreshToken, scopes }),
  ])
}

async function authToken(req, res) {
  if (req.headers['x-requested-with'] !== 'Correlator') return json(res, 400, { error: 'bad_request' })
  let body
  try {
    body = await readJson(req)
  } catch {
    return json(res, 400, { error: 'bad_request' })
  }
  const service = body.service
  if (!SERVICES.includes(service)) return json(res, 400, { error: 'bad_service' })

  const cookieName = `corr_${service}`
  const stored = open(parseCookies(req.headers.cookie)[cookieName] ?? '', KEY)
  if (!stored?.rt) return json(res, 401, { error: 'no_session' })

  let result
  try {
    result = await googleToken({ grant_type: 'refresh_token', refresh_token: stored.rt })
  } catch {
    return json(res, 502, { error: 'upstream_unreachable' })
  }
  if (!result.ok) {
    if (result.body?.error === 'invalid_grant') {
      // Revoked or expired at Google: this session is over.
      return json(res, 401, { error: 'session_revoked' }, { 'Set-Cookie': clearCookie(req, cookieName) })
    }
    return json(res, 502, { error: 'upstream_error' })
  }

  const scopes = String(result.body.scope || stored.scopes.join(' ')).split(' ').filter(Boolean)
  const rt = result.body.refresh_token || stored.rt
  json(
    res,
    200,
    {
      accessToken: result.body.access_token,
      expiresIn: Number(result.body.expires_in) || 3600,
      scopes,
    },
    // Sliding window: every use extends the session another 14 days.
    { 'Set-Cookie': sessionCookie(req, service, { rt, scopes }) },
  )
}

async function authLogout(req, res) {
  if (req.headers['x-requested-with'] !== 'Correlator') return json(res, 400, { error: 'bad_request' })
  let service
  try {
    service = (await readJson(req)).service
  } catch {
    /* treat as "everything" */
  }
  const names = SERVICES.includes(service) ? [service] : SERVICES
  res.writeHead(204, {
    'Set-Cookie': names.map((s) => clearCookie(req, `corr_${s}`)),
    'Cache-Control': 'no-store',
  })
  res.end()
}

async function handleAuth(req, res, url) {
  const route = url.pathname.slice('/api/auth/'.length)
  if (route === 'config' && req.method === 'GET') {
    return json(res, 200, ENABLED ? { enabled: true, clientId: CLIENT_ID } : { enabled: false })
  }
  if (!ENABLED) return json(res, 503, { error: 'auth_disabled' })
  if (route === 'start' && req.method === 'GET') return authStart(req, res, url)
  if (route === 'callback' && req.method === 'GET') return authCallback(req, res, url)
  if (route === 'token' && req.method === 'POST') return authToken(req, res)
  if (route === 'logout' && req.method === 'POST') return authLogout(req, res)
  json(res, 404, { error: 'not_found' })
}

// ---- static files ------------------------------------------------------------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' })
    return res.end()
  }
  let rel
  try {
    rel = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400)
    return res.end()
  }
  if (rel.endsWith('/')) rel += 'index.html'
  const file = normalize(join(root, rel))
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403)
    return res.end()
  }
  try {
    const data = await readFile(file)
    const ext = extname(file)
    const immutable = rel.startsWith('/assets/')
    res.writeHead(200, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
  }
}

// ---- server ------------------------------------------------------------------

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    if (url.pathname.startsWith('/api/auth/')) return await handleAuth(req, res, url)
    await serveStatic(req, res, url)
  } catch (err) {
    console.error(err)
    if (!res.headersSent) json(res, 500, { error: 'server_error' })
    else res.end()
  }
})

server.listen(PORT, () => {
  console.log(
    `Correlator listening on :${PORT} (${ENABLED ? '14-day sign-in enabled' : 'auth backend disabled: missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / SESSION_SECRET'})`,
  )
})
