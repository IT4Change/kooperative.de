import { createConnection } from 'mysql2/promise'

/**
 * Temporary reachability probe for the database hoster: they can open
 * `/api/debug/db-reachability` and see per address whether this server gets
 * through to MySQL, while they debug their firewall for a new source IP.
 *
 * Off unless DB_PROBE_TARGETS lists the addresses to try (comma-separated,
 * e.g. `85.197.81.228,85.197.81.229`); then answers 404 like any unknown path.
 * The targets come from the server environment only, never from the request,
 * so the endpoint cannot be used to reach arbitrary hosts.
 *
 * Each probe is a full login with the app's own credentials, not a bare TCP
 * connect: MySQL counts connections abandoned before the handshake against
 * the source host and blocks it after max_connect_errors (default 100), which
 * would lock out the app itself; a successful login resets that counter.
 * Results are cached for CACHE_MS so reloading the page cannot add up either.
 */

export const CACHE_MS = 30_000
const CONNECT_TIMEOUT_MS = 5_000

/** Error codes mapped to what they say about the path to the server. */
const REASONS: Record<string, string> = {
  ETIMEDOUT: 'keine Antwort beim Verbindungsaufbau (Pakete werden verworfen)',
  ECONNREFUSED: 'Verbindung abgelehnt',
  EHOSTUNREACH: 'Ziel nicht erreichbar',
  ENETUNREACH: 'Netz nicht erreichbar',
  ER_HOST_NOT_PRIVILEGED: 'Netzwerk offen, aber MySQL lässt diesen Host nicht zu',
  ER_HOST_IS_BLOCKED: 'Netzwerk offen, aber MySQL sperrt diesen Host (zu viele Verbindungsfehler)',
  ER_ACCESS_DENIED_ERROR: 'Netzwerk offen, aber Anmeldung abgelehnt',
  ER_DBACCESS_DENIED_ERROR: 'Netzwerk offen, aber kein Zugriff auf die Datenbank',
}

async function probe(host: string, port: number): Promise<string> {
  const { user, password, database } = useRuntimeConfig().db
  try {
    const conn = await createConnection({
      host,
      port,
      user,
      password,
      database,
      connectTimeout: CONNECT_TIMEOUT_MS,
    })
    await conn.end()
    return 'ja'
  } catch (err) {
    // Only the code is shown: messages carry user names and addresses.
    const code = (err as { code?: unknown }).code
    const key = typeof code === 'string' ? code : 'unbekannt'
    return `nein (${REASONS[key] ?? key})`
  }
}

let cached: { at: number; report: Promise<string> } | null = null

async function buildReport(targets: string[], port: number): Promise<string> {
  const checkedAt = new Date().toISOString()
  const lines = await Promise.all(
    targets.map(async (host) => `${host}:${String(port)}  ${await probe(host, port)}`),
  )
  return [`Geprüft: ${checkedAt}`, ...lines, ''].join('\n')
}

export default defineEventHandler(async (event) => {
  const targets = (process.env.DB_PROBE_TARGETS ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  if (targets.length === 0) throw createError({ statusCode: 404 })

  const now = Date.now()
  if (!cached || now - cached.at >= CACHE_MS) {
    // The promise itself is cached, so concurrent requests share one probe run.
    cached = { at: now, report: buildReport(targets, useRuntimeConfig().db.port) }
  }

  setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
  setResponseHeader(event, 'Cache-Control', 'no-store')
  return cached.report
})
