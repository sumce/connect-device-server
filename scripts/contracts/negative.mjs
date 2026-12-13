import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const temp = mkdtempSync(join(tmpdir(), 'cds-contracts-'))
try {
  const copy = join(temp, 'contracts')
  cpSync(fileURLToPath(new URL('../../docs/contracts/', import.meta.url)), copy, { recursive: true })
  const fixture = join(copy, 'examples/device.json')
  const frames = JSON.parse(readFileSync(fixture, 'utf8'))
  assert.equal(frames[0].type, 'hello')
  assert.equal(frames[0].version, 1)
  delete frames[0].version
  writeFileSync(fixture, JSON.stringify(frames, null, 2) + '\n')
  const result = spawnSync(process.execPath, [
    fileURLToPath(new URL('./check.mjs', import.meta.url)), copy
  ], { encoding: 'utf8' })
  if (result.error) throw result.error
  process.stdout.write(result.stdout)
  process.stderr.write(result.stderr)
  assert.equal(result.signal, null)
  assert.equal(typeof result.status, 'number')
  assert.notEqual(result.status, 0, 'corrupted positive fixture unexpectedly passed')
  assert.match(result.stderr, /device positive #1:/)
  assert.match(result.stderr, /required property 'version'/)
  console.log('OK negative verification: corrupted positive rejected (exit ' + result.status + ')')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
