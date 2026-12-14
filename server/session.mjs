import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/** Derives a 256-bit key from the configured session secret. */
export function keyFrom(secret) {
  return createHash('sha256').update(String(secret)).digest()
}

/**
 * Encrypts and authenticates a JSON payload (AES-256-GCM). The result is a
 * url-safe string, so it can be used directly as a cookie value.
 * `ttlMs` is embedded so stale values are rejected even if the cookie lingers.
 */
export function seal(payload, key, ttlMs, now = Date.now()) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = JSON.stringify({ ...payload, exp: now + ttlMs })
  const data = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}

/** Returns the payload, or null if the value is tampered with, malformed or expired. */
export function open(value, key, now = Date.now()) {
  try {
    const raw = Buffer.from(String(value), 'base64url')
    if (raw.length < 29) return null
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    const json = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
    const payload = JSON.parse(json)
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null
    return payload
  } catch {
    return null
  }
}

export function parseCookies(header) {
  const out = {}
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

export function serializeCookie(name, value, { maxAgeSec, secure, path = '/api/auth' }) {
  const parts = [`${name}=${value}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}
