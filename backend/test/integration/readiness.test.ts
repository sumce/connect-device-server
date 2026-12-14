import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../../src/app.js'
import { loadConfig } from '../../src/config.js'
import { createDatabase } from '../../src/database.js'
import type { Logger } from '../../src/logging.js'
import { request, type CapturedLog, type HttpResponse } from '../support/http.js'

interface TcpProxy {
  port: number
  close(): Promise<void>
}

async function startProxy(targetHost: string, targetPort: number, port = 0): Promise<TcpProxy> {
  const sockets = new Set<net.Socket>()
  const server = net.createServer((client) => {
    const upstream = net.connect(targetPort, targetHost)
    sockets.add(client)
    sockets.add(upstream)

    const closeBoth = (): void => {
      sockets.delete(client)
      sockets.delete(upstream)
      client.destroy()
      upstream.destroy()
    }
    client.on('error', closeBoth)
    upstream.on('error', closeBoth)
    client.on('close', closeBoth)
    upstream.on('close', closeBoth)
    client.pipe(upstream)
    upstream.pipe(client)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve())
  })

  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('proxy did not bind a TCP port')
  }

  let closed = false
  return {
    port: address.port,
    async close() {
      if (closed) return
      closed = true
      for (const socket of sockets) socket.destroy()
      sockets.clear()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

test('readiness goes down when PostgreSQL is unreachable and recovers with the same app', { timeout: 30_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cd-integration-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const writeSecret = (name: string, value: string): string => {
    const path = join(dir, name)
    writeFileSync(path, value, 'utf8')
    return path
  }

  const targetHost = process.env.TEST_DB_HOST ?? '127.0.0.1'
  const targetPort = Number(process.env.TEST_DB_PORT ?? '5432')
  const dbPassword = process.env.TEST_DB_PASSWORD ?? 'connect'

  const proxies: TcpProxy[] = []
  const proxy = await startProxy(targetHost, targetPort)
  proxies.push(proxy)

  const config = loadConfig({
    PUBLIC_URL: 'http://localhost:3000',
    REGISTRATION: 'closed',
    DB_HOST: '127.0.0.1',
    DB_PORT: String(proxy.port),
    DB_NAME: process.env.TEST_DB_NAME ?? 'connect',
    DB_USER: process.env.TEST_DB_USER ?? 'connect',
    DB_PASSWORD_FILE: writeSecret('db_password', dbPassword),
    DB_POOL_MAX: '2',
    OAUTH_CLIENT_SECRET_FILE: writeSecret('oauth_client_secret', 'integration-oauth-secret'),
    PAIRING_HMAC_KEY_FILE: writeSecret('pairing_hmac_key', 'integration-pairing-key'),
  })

  const logs: CapturedLog[] = []
  const logger: Logger = {
    info: (record) => logs.push({ level: 'info', record }),
    warn: (record) => logs.push({ level: 'warn', record }),
    error: (record) => logs.push({ level: 'error', record }),
  }

  const db = createDatabase(config.db, logger)
  const app = createApp({ config, db, logger })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address !== null && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}`

  t.after(async () => {
    for (const item of proxies) await item.close()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
    await db.close()
  })

  const up = await request(base, '/health/ready')
  assert.equal(up.status, 200)
  assert.deepEqual(JSON.parse(up.body), { status: 'up' })

  await proxy.close()
  const down = await request(base, '/health/ready')
  assert.equal(down.status, 503)
  assert.deepEqual(JSON.parse(down.body), { status: 'down' })

  proxies.push(await startProxy(targetHost, targetPort, proxy.port))
  let recovered: HttpResponse | undefined
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    recovered = await request(base, '/health/ready')
    if (recovered.status === 200) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.equal(recovered?.status, 200)
  assert.deepEqual(JSON.parse(recovered?.body ?? '{}'), { status: 'up' })

  const escapedPassword = dbPassword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  assert.doesNotMatch(JSON.stringify(logs), new RegExp(escapedPassword))
})
