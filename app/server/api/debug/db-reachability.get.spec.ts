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
vi.mock(import('node:os'), async (importOriginal) => ({
  ...(await importOriginal()),
  hostname: () => 'pve02-test',
}))

vi.mock(import('#app/nuxt'), async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRuntimeConfig: () => globalThis.useRuntimeConfig(),
}))

const DB = { host: 'db.example.org', port: 3307, user: 'koop', password: 'pw', database: 'koop' }

function fakeConn(user: unknown = 'koop@203.0.113.7') {
  return {
    query: vi.fn(async () => Promise.resolve([[{ user }], []])),
    end: vi.fn(async () => Promise.resolve()),
  }
}

const fetchMock = vi.fn()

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
  createConnection.mockImplementation(async () => Promise.resolve(fakeConn()))
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(new Response('203.0.113.7\n'))
  vi.stubGlobal('fetch', fetchMock)
  globalThis.useRuntimeConfig = (() => ({ db: DB })) as never
  vi.stubEnv('DB_PROBE_TARGETS', '192.0.2.1, 192.0.2.2')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T04:09:17.000Z'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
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
      .mockResolvedValueOnce(fakeConn())
      .mockRejectedValueOnce(fail('ETIMEDOUT'))
    const { default: handler } = await load()

    const { event, body } = await call(handler)

    expect(body).toBe(
      'Geprüft: 2026-12-05T04:09:17.000Z\n' +
        'Quelle:  pve02-test, öffentliche IPv4 203.0.113.7\n' +
        '192.0.2.1:3307  ja (MySQL sieht die Verbindung von 203.0.113.7)\n' +
        '192.0.2.2:3307  nein (keine Antwort beim Verbindungsaufbau (Pakete werden verworfen))\n',
    )
    expect(headerOf(event, 'content-type')).toBe('text/plain; charset=utf-8')
    expect(headerOf(event, 'cache-control')).toBe('no-store')
  })

  it('closes the connection after a successful login', async () => {
    const conn = fakeConn()
    createConnection.mockResolvedValue(conn)
    const { default: handler } = await load()

    await call(handler)

    expect(conn.end).toHaveBeenCalledTimes(2)
  })

  it('closes the connection even when asking for the seen address fails', async () => {
    vi.stubEnv('DB_PROBE_TARGETS', '192.0.2.1')
    const conn = fakeConn()
    conn.query.mockRejectedValue(fail('PROTOCOL_CONNECTION_LOST'))
    createConnection.mockResolvedValue(conn)
    const { default: handler } = await load()

    const { body } = await call(handler)

    expect(body).toContain('192.0.2.1:3307  nein (PROTOCOL_CONNECTION_LOST)')
    expect(conn.end).toHaveBeenCalledOnce()
  })

  it.each([
    ['without a host part', 'koop'],
    ['when the server returns no user', null],
  ])('answers a plain yes %s, never the user name', async (_, user) => {
    vi.stubEnv('DB_PROBE_TARGETS', '192.0.2.1')
    createConnection.mockResolvedValue(fakeConn(user))
    const { default: handler } = await load()

    const { body } = await call(handler)

    expect(body).toContain('192.0.2.1:3307  ja\n')
    expect(body).not.toContain('koop')
  })

  it('asks an outside echo service for the public IPv4, with a timeout', async () => {
    const { default: handler, PUBLIC_IP_URL } = await load()

    await call(handler)

    expect(fetchMock).toHaveBeenCalledWith(PUBLIC_IP_URL, {
      signal: expect.any(AbortSignal) as AbortSignal,
    })
  })

  it.each([
    ['the service fails', () => fetchMock.mockRejectedValue(new Error('offline'))],
    ['the service errors', () => fetchMock.mockResolvedValue(new Response('x', { status: 503 }))],
    ['the answer is no IPv4', () => fetchMock.mockResolvedValue(new Response('<html>'))],
  ])('reports the public IP as unknown when %s', async (_, arrange) => {
    arrange()
    const { default: handler } = await load()

    const { body } = await call(handler)

    expect(body).toContain('Quelle:  pve02-test, öffentliche IPv4 unbekannt\n')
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
