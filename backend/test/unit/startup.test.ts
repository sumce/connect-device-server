import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const serverPath = fileURLToPath(new URL('../../src/server.js', import.meta.url))

function run(publicUrl?: string): ReturnType<typeof spawnSync> {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (publicUrl === undefined) delete env.PUBLIC_URL
  else env.PUBLIC_URL = publicUrl
  return spawnSync(process.execPath, [serverPath], { env, encoding: 'utf8', timeout: 10_000 })
}

test('startup exits with readable errors for invalid PUBLIC_URL', () => {
  const cases: Array<[string | undefined, RegExp]> = [
    [undefined, /PUBLIC_URL is required/],
    ['https://connect.example.com/path', /must not include a path, query, or fragment/],
    ['http://connect.example.com', /must be an HTTPS origin/],
  ]

  for (const [value, pattern] of cases) {
    const result = run(value)
    assert.equal(
      result.status,
      1,
      `expected exit 1 for ${String(value)}: ${String(result.stderr)}`,
    )
    assert.match(String(result.stderr), pattern)
  }
})
