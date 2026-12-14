import { describe, expect, it } from 'vitest'
import { keyFrom, open, parseCookies, seal, serializeCookie } from './session.mjs'

const key = keyFrom('a-test-secret-that-is-long-enough-for-use')

describe('seal / open', () => {
  it('round-trips a payload', () => {
    const value = seal({ rt: 'refresh-token', scopes: ['a', 'b'] }, key, 60_000)
    expect(open(value, key)).toMatchObject({ rt: 'refresh-token', scopes: ['a', 'b'] })
  })

  it('does not expose the payload in the cookie value', () => {
    expect(seal({ rt: 'super-secret-refresh-token' }, key, 60_000)).not.toContain('super-secret')
  })

  it('rejects expired values', () => {
    const value = seal({ rt: 'x' }, key, 1_000, 1_000)
    expect(open(value, key, 1_999)).not.toBeNull()
    expect(open(value, key, 2_001)).toBeNull()
  })

  it('rejects tampered values and the wrong key', () => {
    const value = seal({ rt: 'x' }, key, 60_000)
    const raw = Buffer.from(value, 'base64url')
    raw[raw.length - 1] ^= 1
    expect(open(raw.toString('base64url'), key)).toBeNull()
    expect(open(value, keyFrom('a-different-secret-of-sufficient-length'))).toBeNull()
  })

  it('rejects garbage', () => {
    expect(open('', key)).toBeNull()
    expect(open('not-a-real-value', key)).toBeNull()
  })
})

describe('cookies', () => {
  it('parses a cookie header', () => {
    expect(parseCookies('a=1; corr_core=abc=; b=2')).toEqual({ a: '1', corr_core: 'abc=', b: '2' })
    expect(parseCookies(undefined)).toEqual({})
  })

  it('serializes hardened cookies', () => {
    const cookie = serializeCookie('corr_core', 'v', { maxAgeSec: 100, secure: true })
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Max-Age=100')
    expect(serializeCookie('x', 'v', { maxAgeSec: 1, secure: false })).not.toContain('Secure')
  })
})
