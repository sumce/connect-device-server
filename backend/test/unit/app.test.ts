import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import type { Express } from 'express'
import { createApp } from '../../src/app.js'
import type { Logger } from '../../src/logging.js'
import {
  request,
  waitForRequestLog,
  type CapturedLog,
} from '../support/http.js'

const PUBLIC_URL = 'https://connect.example.com'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

interface TestApp {
  base: string
  logs: CapturedLog[]
  close(): Promise<void>
}

async function start(options: {
  trustProxyHops?: number
  dbCheck?: () => Promise<void>
  configureRoutes?: (app: Express) => void
} = {}): Promise<TestApp> {
  const logs: CapturedLog[] = []
  const logger: Logger = {
    info: (record) => logs.push({ level: 'info', record }),
    warn: (record) => logs.push({ level: 'warn', record }),
    error: (record) => logs.push({ level: 'error', record }),
  }

  const app = createApp({
    config: { publicUrl: PUBLIC_URL, trustProxyHops: options.trustProxyHops ?? 0 },
    db: { check: options.dbCheck ?? (async () => undefined) },
    logger,
    configureRoutes: options.configureRoutes,
  })

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address !== null && typeof address !== 'string')

  return {
    base: `http://127.0.0.1:${address.port}`,
    logs,
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    }),
  }
}

test('404 and unexpected errors use Problem bodies and audit requestId', async () => {
  const app = await start({
    configureRoutes: (expressApp) => {
      expressApp.get('/api/v1/boom', () => {
        throw new Error('SECRET_SHOULD_NOT_LEAK')
      })
    },
  })

  try {
    const missing = await request(app.base, '/api/v1/missing?token=SECRET_QUERY')
    assert.equal(missing.status, 404)
    const missingBody = JSON.parse(missing.body) as Record<string, unknown>
    assert.deepEqual(Object.keys(missingBody).sort(), ['code', 'message', 'requestId'])
    assert.equal(missingBody.code, 'NOT_FOUND')
    assert.match(String(missingBody.requestId), UUID)
    assert.equal(missing.headers['x-request-id'], missingBody.requestId)
    assert.equal(missing.headers['cache-control'], 'no-store')

    const missingLog = await waitForRequestLog(app.logs, String(missingBody.requestId))
    assert.equal(missingLog.status, 404)
    assert.equal(missingLog.code, 'NOT_FOUND')
    assert.equal(missingLog.path, '/api/v1/missing')
    assert.doesNotMatch(JSON.stringify(missingLog), /SECRET_QUERY|\?/)

    const boom = await request(app.base, '/api/v1/boom')
    assert.equal(boom.status, 500)
    const boomBody = JSON.parse(boom.body) as Record<string, unknown>
    assert.deepEqual(Object.keys(boomBody).sort(), ['code', 'message', 'requestId'])
    assert.equal(boomBody.code, 'INTERNAL_ERROR')
    assert.match(String(boomBody.requestId), UUID)
    assert.doesNotMatch(boom.body, /SECRET_SHOULD_NOT_LEAK/)

    const boomLog = await waitForRequestLog(app.logs, String(boomBody.requestId))
    assert.equal(boomLog.status, 500)
    assert.equal(boomLog.code, 'INTERNAL_ERROR')
    assert.doesNotMatch(JSON.stringify(app.logs), /SECRET_SHOULD_NOT_LEAK|SECRET_QUERY/)
  } finally {
    await app.close()
  }
})

test('write requests require the public Origin and X-Connect-Device marker', async () => {
  const reached: string[] = []
  const app = await start({
    configureRoutes: (expressApp) => {
      const paths = [
        '/api/v1/me',
        '/api/v1/pairings/redeem',
        '/mcp',
        '/oauth2/token',
        '/.well-known/oauth-authorization-server',
        '/ws/v1/device',
      ]
      for (const path of paths) {
        expressApp.all(path, (req, res) => {
          reached.push(`${req.method} ${path}`)
          res.status(204).end()
        })
      }
    },
  })

  try {
    const missingOrigin = await request(app.base, '/api/v1/me', { method: 'POST' })
    assert.equal(missingOrigin.status, 403)
    const missingOriginBody = JSON.parse(missingOrigin.body) as Record<string, unknown>
    assert.equal(missingOriginBody.code, 'ORIGIN_REJECTED')
    assert.match(String(missingOriginBody.requestId), UUID)
    assert.equal(missingOrigin.headers['cache-control'], 'no-store')

    const wrongOrigin = await request(app.base, '/api/v1/me', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'X-Connect-Device': '1' },
    })
    assert.equal(wrongOrigin.status, 403)

    const missingMarker = await request(app.base, '/api/v1/me', {
      method: 'POST',
      headers: { Origin: PUBLIC_URL },
    })
    assert.equal(missingMarker.status, 403)

    const allowed = await request(app.base, '/api/v1/me', {
      method: 'POST',
      headers: { Origin: PUBLIC_URL, 'X-Connect-Device': '1' },
    })
    assert.equal(allowed.status, 204)

    const read = await request(app.base, '/api/v1/me')
    assert.equal(read.status, 204)

    const crossSitePreflight = await request(app.base, '/api/v1/me', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    })
    assert.equal(crossSitePreflight.status, 403)
    assert.equal(
      (JSON.parse(crossSitePreflight.body) as Record<string, unknown>).code,
      'ORIGIN_REJECTED',
    )

    const exempt = [
      { method: 'POST', path: '/api/v1/pairings/redeem' },
      { method: 'POST', path: '/mcp' },
      { method: 'POST', path: '/oauth2/token' },
      { method: 'GET', path: '/.well-known/oauth-authorization-server' },
      { method: 'GET', path: '/ws/v1/device' },
    ]
    for (const item of exempt) {
      const res = await request(app.base, item.path, { method: item.method })
      assert.equal(res.status, 204, `${item.method} ${item.path} should bypass the origin guard`)
    }

    assert.deepEqual(reached, [
      'POST /api/v1/me',
      'GET /api/v1/me',
      'POST /api/v1/pairings/redeem',
      'POST /mcp',
      'POST /oauth2/token',
      'GET /.well-known/oauth-authorization-server',
      'GET /ws/v1/device',
    ])
  } finally {
    await app.close()
  }
})

test('readiness returns up/down and refuses non-private clients', async () => {
  let healthyCalls = 0
  const healthy = await start({
    dbCheck: async () => {
      healthyCalls += 1
    },
  })
  try {
    const up = await request(healthy.base, '/health/ready')
    assert.equal(up.status, 200)
    assert.deepEqual(JSON.parse(up.body), { status: 'up' })
    assert.equal(healthyCalls, 1)
  } finally {
    await healthy.close()
  }

  const unhealthy = await start({
    dbCheck: async () => {
      throw new Error('database unavailable')
    },
  })
  try {
    const down = await request(unhealthy.base, '/health/ready')
    assert.equal(down.status, 503)
    assert.deepEqual(JSON.parse(down.body), { status: 'down' })
  } finally {
    await unhealthy.close()
  }

  let proxiedCalls = 0
  const proxied = await start({
    trustProxyHops: 1,
    dbCheck: async () => {
      proxiedCalls += 1
    },
  })
  try {
    const denied = await request(proxied.base, '/health/ready', {
      headers: { 'X-Forwarded-For': '203.0.113.7' },
    })
    assert.equal(denied.status, 403)
    assert.equal(denied.body, '')
    assert.equal(proxiedCalls, 0)

    const internal = await request(proxied.base, '/health/ready', {
      headers: { 'X-Forwarded-For': '127.0.0.1' },
    })
    assert.equal(internal.status, 200)
    assert.equal(proxiedCalls, 1)
  } finally {
    await proxied.close()
  }
})

test('security headers and no-store are applied', async () => {
  const app = await start({
    configureRoutes: (expressApp) => {
      expressApp.get('/api/v1/me', (_req, res) => {
        res.status(200).json({ ok: true })
      })
    },
  })

  try {
    const api = await request(app.base, '/api/v1/me')
    assert.equal(api.status, 200)
    assert.equal(api.headers['cache-control'], 'no-store')
    assert.equal(api.headers['x-content-type-options'], 'nosniff')
    assert.equal(api.headers['x-powered-by'], undefined)
    assert.ok(api.headers['content-security-policy'])

    const notFound = await request(app.base, '/api/v1/missing')
    assert.equal(notFound.status, 404)
    assert.equal(notFound.headers['cache-control'], 'no-store')

    const health = await request(app.base, '/health/ready')
    assert.equal(health.status, 200)
    assert.equal(health.headers['x-content-type-options'], 'nosniff')
    assert.equal(health.headers['x-powered-by'], undefined)
  } finally {
    await app.close()
  }
})
