import { hostname } from 'node:os'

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
 *
 * The report names the source, since a firewall rule is about the address the
 * packets leave with: the machine's hostname and its public IPv4 as an outside
 * echo service sees it (behind NAT the local address says nothing), and on a
 * successful login the address MySQL itself saw the connection come from.
 */

export const CACHE_MS = 30_000
const CONNECT_TIMEOUT_MS = 5_000
export const PUBLIC_IP_URL = 'https://ipv4.icanhazip.com'
const PUBLIC_IP_TIMEOUT_MS = 3_000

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
    try {
      // USER() is "user@host" with the host as the server saw it; only the
      // host part is shown, the user name stays out of the report.
      const [rows] = await conn.query('SELECT USER() AS user')
      const user = (rows as { user?: unknown }[])[0]?.user
      const seenAs = typeof user === 'string' ? user.split('@')[1] : undefined
      return seenAs ? `ja (MySQL sieht die Verbindung von ${seenAs})` : 'ja'
    } finally {
      await conn.end()
    }
  } catch (err) {
    // Only the code is shown: messages carry user names and addresses.
    const code = (err as { code?: unknown }).code
    const key = typeof code === 'string' ? code : 'unbekannt'
    return `nein (${REASONS[key] ?? key})`
  }
}

async function publicIp(): Promise<string> {
  try {
    const res = await fetch(PUBLIC_IP_URL, { signal: AbortSignal.timeout(PUBLIC_IP_TIMEOUT_MS) })
    const ip = res.ok ? (await res.text()).trim() : ''
    return /^[\d.]+$/.test(ip) ? ip : 'unbekannt'
  } catch {
    return 'unbekannt'
  }
}

let cached: { at: number; report: Promise<string> } | null = null

async function buildReport(targets: string[], port: number): Promise<string> {
  const checkedAt = new Date().toISOString()
  const [source, ...lines] = await Promise.all([
    publicIp(),
    ...targets.map(async (host) => `${host}:${String(port)}  ${await probe(host, port)}`),
  ])
  return [
    `Geprüft: ${checkedAt}`,
    `Quelle:  ${hostname()}, öffentliche IPv4 ${source}`,
    ...lines,
    '',
  ].join('\n')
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
