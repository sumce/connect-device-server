import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

const connectionString = process.env.DATABASE_URL
assert.ok(connectionString, 'DATABASE_URL is required')

const client = new Client({ connectionString })
await client.connect()

const expectedTables = [
  'users', 'sessions', 'pairings', 'devices', 'oauth_clients', 'oauth_flows',
  'oauth_codes', 'grants', 'grant_devices', 'oauth_tokens', 'events'
]

const { rows: tableRows } = await client.query(
  `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
)
const present = new Set(tableRows.map(row => row.table_name))
for (const table of expectedTables) assert.ok(present.has(table), `missing table ${table}`)

async function columns(table) {
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [table]
  )
  return new Set(rows.map(row => row.column_name))
}

const required = {
  grants: ['current_scope', 'expires_at', 'revoked_at'],
  oauth_tokens: ['kind', 'rotated_from', 'consumed_at', 'expires_at'],
  oauth_codes: ['code_challenge', 'code_challenge_method', 'consumed_at'],
  sessions: ['id', 'token_hash', 'expires_at'],
  events: ['request_id', 'device_id', 'action', 'outcome', 'at']
}
for (const [table, cols] of Object.entries(required)) {
  const actual = await columns(table)
  for (const col of cols) assert.ok(actual.has(col), `${table} missing column ${col}`)
}

// Cascade: deleting a user must clear sessions and devices.
const userId = randomUUID()
const deviceId = randomUUID()
await client.query(
  `INSERT INTO users (id, username, normalized_name, password_hash, recovery_hash) VALUES ($1, $2, $2, 'x', 'y')`,
  [userId, 'cascade_probe']
)
await client.query(
  `INSERT INTO devices (id, owner_id, name, platform, token_hash) VALUES ($1, $2, 'probe', 'test', 'probe-token')`,
  [deviceId, userId]
)
await client.query(
  `INSERT INTO sessions (id, owner_id, token_hash, expires_at) VALUES ($1, $2, 'probe-session', now() + interval '1 day')`,
  [randomUUID(), userId]
)
await client.query(`DELETE FROM users WHERE id = $1`, [userId])

const { rows: leftover } = await client.query(
  `SELECT
     (SELECT count(*) FROM devices WHERE owner_id = $1) AS devices,
     (SELECT count(*) FROM sessions WHERE owner_id = $1) AS sessions`,
  [userId]
)
assert.equal(Number(leftover[0].devices), 0, 'devices were not cascaded')
assert.equal(Number(leftover[0].sessions), 0, 'sessions were not cascaded')

await client.end()
console.log('OK schema assertions:', expectedTables.length, 'tables, required columns, cascade delete')
