// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import '../../../test/setup-server'
import { createTestEvent } from '../../../test/helpers/event'

import type { H3Event } from 'h3'

/**
 * Temporary probe for the database hoster: does this server get through to
 * MySQL on each configured address? Answers yes/no with the reason, never
 * leaks error messages, and never probes more often than once per cache window.
 */
const createConnection = vi.hoisted(() => vi.fn())
vi.mock(import('mysql2/promise'), () => ({ createConnection }))

vi.mock(import('#app/nuxt'), async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRuntimeConfig: () => globalThis.useRuntimeConfig(),
}))

const DB = { host: 'db.example.org', port: 3307, user: 'koop', password: 'pw', database: 'koop' }

function fail(code: unknown, message = 'Access denied for user koop@203.0.113.7') {
  return Object.assign(new Error(message), { code })
}

async function load() {
  vi.resetModules()
  return import('./db-reachability.get')
}

async function call(handler: (e: H3Event) => unknown) {
  const event = createTestEvent({ url: '/api/debug/db-reachability' })
  const body = (await handler(event)) as string
  return { event, body }
}

function headerOf(event: H3Event, name: string): unknown {
  const calls = (event.node.res.setHeader as ReturnType<typeof vi.fn>).mock.calls
  return calls.find(([n]) => String(n).toLowerCase() === name)?.[1]
}

beforeEach(() => {
  createConnection.mockReset()
  createConnection.mockResolvedValue({ end: vi.fn(async () => Promise.resolve()) })
  globalThis.useRuntimeConfig = (() => ({ db: DB })) as never
  vi.stubEnv('DB_PROBE_TARGETS', '192.0.2.1, 192.0.2.2')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T04:09:17.000Z'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('GET /api/debug/db-reachability', () => {
  it('is off (404) unless targets are configured', async () => {
    vi.stubEnv('DB_PROBE_TARGETS', ' , ')
    const { default: handler } = await load()

    await expect(call(handler)).rejects.toMatchObject({ statusCode: 404 })
    expect(createConnection).not.toHaveBeenCalled()
  })

  it('is off (404) when the variable is missing entirely', async () => {
    vi.stubEnv('DB_PROBE_TARGETS', undefined)
    const { default: handler } = await load()

    await expect(call(handler)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('logs in to every target with the app credentials and a short timeout', async () => {
    const { default: handler } = await load()

    await call(handler)

    for (const host of ['192.0.2.1', '192.0.2.2']) {
      expect(createConnection).toHaveBeenCalledWith({
        host,
        port: 3307,
        user: 'koop',
        password: 'pw',
        database: 'koop',
        connectTimeout: 5000,
      })
    }
  })

  it('answers yes/no per target as uncached plain text with a timestamp', async () => {
    createConnection
      .mockResolvedValueOnce({ end: vi.fn(async () => Promise.resolve()) })
      .mockRejectedValueOnce(fail('ETIMEDOUT'))
    const { default: handler } = await load()

    const { event, body } = await call(handler)

    expect(body).toBe(
      'Geprüft: 2026-12-05T04:09:17.000Z\n' +
        '192.0.2.1:3307  ja\n' +
        '192.0.2.2:3307  nein (keine Antwort beim Verbindungsaufbau (Pakete werden verworfen))\n',
    )
    expect(headerOf(event, 'content-type')).toBe('text/plain; charset=utf-8')
    expect(headerOf(event, 'cache-control')).toBe('no-store')
  })

  it('closes the connection after a successful login', async () => {
    const end = vi.fn(async () => Promise.resolve())
    createConnection.mockResolvedValue({ end })
    const { default: handler } = await load()

    await call(handler)

    expect(end).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['ECONNREFUSED', 'Verbindung abgelehnt'],
    ['EHOSTUNREACH', 'Ziel nicht erreichbar'],
    ['ENETUNREACH', 'Netz nicht erreichbar'],
    ['ER_HOST_NOT_PRIVILEGED', 'Netzwerk offen, aber MySQL lässt diesen Host nicht zu'],
    [
      'ER_HOST_IS_BLOCKED',
      'Netzwerk offen, aber MySQL sperrt diesen Host (zu viele Verbindungsfehler)',
    ],
    ['ER_ACCESS_DENIED_ERROR', 'Netzwerk offen, aber Anmeldung abgelehnt'],
    ['ER_DBACCESS_DENIED_ERROR', 'Netzwerk offen, aber kein Zugriff auf die Datenbank'],
    ['ESOMETHINGELSE', 'ESOMETHINGELSE'],
    [undefined, 'unbekannt'],
    [42, 'unbekannt'],
  ])('explains %s without leaking the error message', async (code, reason) => {
    vi.stubEnv('DB_PROBE_TARGETS', '192.0.2.1')
    createConnection.mockRejectedValue(fail(code))
    const { default: handler } = await load()

    const { body } = await call(handler)

    expect(body).toContain(`192.0.2.1:3307  nein (${reason})`)
    expect(body).not.toContain('koop@')
  })

  it('probes at most once per cache window, so MySQL never blocks this host', async () => {
    const { default: handler, CACHE_MS } = await load()

    const first = await call(handler)
    vi.setSystemTime(Date.now() + CACHE_MS - 1)
    const second = await call(handler)

    expect(second.body).toBe(first.body)
    expect(createConnection).toHaveBeenCalledTimes(2)

    vi.setSystemTime(Date.now() + 1)
    const third = await call(handler)

    expect(createConnection).toHaveBeenCalledTimes(4)
    expect(third.body).toContain(new Date().toISOString())
  })

  it('lets concurrent requests share one probe run', async () => {
    const { default: handler } = await load()

    await Promise.all([call(handler), call(handler), call(handler)])

    expect(createConnection).toHaveBeenCalledTimes(2)
  })
})
