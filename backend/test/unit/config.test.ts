import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ConfigError, loadConfig } from '../../src/config.js'

const SECRETS = {
  DB_PASSWORD_FILE: 'db-password',
  OAUTH_CLIENT_SECRET_FILE: 'oauth-secret',
  PAIRING_HMAC_KEY_FILE: 'pairing-hmac-key',
} as const

function fixture(t: TestContext): { env: NodeJS.ProcessEnv; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'cd-config-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const env: NodeJS.ProcessEnv = { PUBLIC_URL: 'https://connect.example.com' }
  for (const [name, value] of Object.entries(SECRETS)) {
    const path = join(dir, name)
    writeFileSync(path, `${value}\n`, 'utf8')
    env[name] = path
  }
  return { env, dir }
}

function rejects(pattern: RegExp): (error: unknown) => boolean {
  return (error) => {
    assert.ok(error instanceof ConfigError, `expected ConfigError, got ${String(error)}`)
    assert.match(error.message, pattern)
    return true
  }
}

test('loads documented defaults and reads secret files', (t) => {
  const { env } = fixture(t)
  const config = loadConfig(env)

  assert.equal(config.publicUrl, 'https://connect.example.com')
  assert.equal(config.registration, 'first')
  assert.equal(config.trustProxyHops, 0)
  assert.equal(config.auditRetentionDays, 30)
  assert.equal(config.db.host, 'db')
  assert.equal(config.db.port, 5432)
  assert.equal(config.db.name, 'connect')
  assert.equal(config.db.user, 'connect_app')
  assert.equal(config.db.password, 'db-password')
  assert.equal(config.db.poolMax, 10)
  assert.equal(config.secrets.oauthClientSecret, 'oauth-secret')
  assert.equal(config.secrets.pairingHmacKey, 'pairing-hmac-key')
})

test('accepts explicit overrides', (t) => {
  const { env } = fixture(t)
  const config = loadConfig({
    ...env,
    REGISTRATION: 'closed',
    TRUST_PROXY_HOPS: '2',
    AUDIT_RETENTION_DAYS: '7',
    DB_HOST: '127.0.0.1',
    DB_PORT: '6543',
    DB_NAME: 'other',
    DB_USER: 'app',
    DB_POOL_MAX: '4',
  })

  assert.equal(config.registration, 'closed')
  assert.equal(config.trustProxyHops, 2)
  assert.equal(config.auditRetentionDays, 7)
  assert.equal(config.db.host, '127.0.0.1')
  assert.equal(config.db.port, 6543)
  assert.equal(config.db.name, 'other')
  assert.equal(config.db.user, 'app')
  assert.equal(config.db.poolMax, 4)
})

test('rejects missing or malformed PUBLIC_URL', (t) => {
  const { env } = fixture(t)
  const withoutPublicUrl = { ...env }
  delete withoutPublicUrl.PUBLIC_URL

  assert.throws(() => loadConfig(withoutPublicUrl), rejects(/PUBLIC_URL is required/))
  assert.throws(() => loadConfig({ ...env, PUBLIC_URL: 'not a url' }), rejects(/valid absolute URL/))
  assert.throws(() => loadConfig({ ...env, PUBLIC_URL: 'https://connect.example.com/path' }), rejects(/path, query, or fragment/))
  assert.throws(() => loadConfig({ ...env, PUBLIC_URL: 'https://connect.example.com/?x=1' }), rejects(/path, query, or fragment/))
  assert.throws(() => loadConfig({ ...env, PUBLIC_URL: 'https://connect.example.com/#fragment' }), rejects(/path, query, or fragment/))
  assert.throws(() => loadConfig({ ...env, PUBLIC_URL: 'http://connect.example.com' }), rejects(/HTTPS origin/))
  assert.throws(() => loadConfig({ ...env, PUBLIC_URL: 'https://user:password@connect.example.com' }), rejects(/credentials/))
})

test('allows HTTP only for localhost-style origins', (t) => {
  const { env } = fixture(t)
  for (const value of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
    const config = loadConfig({ ...env, PUBLIC_URL: value })
    assert.equal(config.publicUrl, new URL(value).origin)
  }
  assert.equal(loadConfig({ ...env, PUBLIC_URL: 'https://connect.example.com/' }).publicUrl, 'https://connect.example.com')
})

test('rejects invalid enumerations and numeric settings', (t) => {
  const { env } = fixture(t)
  assert.throws(() => loadConfig({ ...env, REGISTRATION: 'everyone' }), rejects(/REGISTRATION must be one of/))
  for (const value of ['-1', 'abc', '1.5']) {
    assert.throws(() => loadConfig({ ...env, TRUST_PROXY_HOPS: value }), rejects(/TRUST_PROXY_HOPS must be/))
  }
  for (const value of ['0', '-1', 'abc']) {
    assert.throws(() => loadConfig({ ...env, AUDIT_RETENTION_DAYS: value }), rejects(/AUDIT_RETENTION_DAYS must be/))
  }
  for (const value of ['0', '70000', 'abc']) {
    assert.throws(() => loadConfig({ ...env, DB_PORT: value }), rejects(/DB_PORT must be/))
  }
  assert.throws(() => loadConfig({ ...env, DB_POOL_MAX: '0' }), rejects(/DB_POOL_MAX must be/))
})

test('rejects missing, unreadable, and empty secret files without leaking contents', (t) => {
  const { env, dir } = fixture(t)

  const withoutDbPassword = { ...env }
  delete withoutDbPassword.DB_PASSWORD_FILE
  assert.throws(() => loadConfig(withoutDbPassword), rejects(/DB_PASSWORD_FILE is required/))
  assert.throws(
    () => loadConfig({ ...env, DB_PASSWORD_FILE: join(dir, 'missing') }),
    rejects(/DB_PASSWORD_FILE is not readable/),
  )

  const emptyPath = join(dir, 'empty')
  writeFileSync(emptyPath, '\n', 'utf8')
  assert.throws(
    () => loadConfig({ ...env, OAUTH_CLIENT_SECRET_FILE: emptyPath }),
    rejects(/OAUTH_CLIENT_SECRET_FILE is empty/),
  )
  assert.throws(
    () => loadConfig({ ...env, PAIRING_HMAC_KEY_FILE: emptyPath }),
    rejects(/PAIRING_HMAC_KEY_FILE is empty/),
  )

  const marker = 'TOP-SECRET-VALUE'
  const markerPath = join(dir, 'marker')
  writeFileSync(markerPath, marker, 'utf8')
  assert.throws(
    () => loadConfig({ ...env, PUBLIC_URL: 'https://connect.example.com/path', DB_PASSWORD_FILE: markerPath }),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError)
      assert.doesNotMatch(error.message, new RegExp(marker))
      return true
    },
  )
})
