import fs from 'node:fs'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
const ajv = new Ajv({ allErrors: true })
addFormats(ajv)
const root = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../../docs/contracts/', import.meta.url))
const read = path => JSON.parse(fs.readFileSync(join(root, path), 'utf8'))
const frame = ajv.compile(read('device.schema.json'))
const valid = read('examples/device.json')
const invalid = read('examples/device.invalid.json')
assert.equal(valid.length, 12)
assert.equal(invalid.length, 7)
for (const [index, item] of valid.entries()) assert(frame(item), `device positive #${index + 1}: ${ajv.errorsText(frame.errors)}`)
for (const item of invalid) assert.equal(frame(item), false)
const { tools } = read('mcp-tools.json')
const pairs = read('examples/mcp.json')
assert.equal(tools.length, 4)
assert.equal(pairs.length, 4)
assert.equal(new Set(tools.map(t => t.name)).size, tools.length)
assert.deepEqual(pairs.map(p => p.request.params.name), tools.map(t => t.name))
for (const { request, response } of pairs) {
  const tool = tools.find(t => t.name === request.params.name)
  const output = response.result.structuredContent
  assert.equal(request.id, response.id)
  assert(ajv.validate(tool.inputSchema, request.params.arguments), ajv.errorsText())
  assert(ajv.validate(tool.outputSchema, output), ajv.errorsText())
  assert.deepEqual(JSON.parse(response.result.content[0].text), output)
  if (tool.name === 'list_devices') continue
  const job = valid.find(f => f.type === 'request' && f.tool === tool.name)
  const { deviceId, ...args } = request.params.arguments
  assert.equal(deviceId, pairs[0].response.result.structuredContent.devices[0].id)
  assert.deepEqual(job.arguments, args)
  assert.deepEqual(valid.find(f => f.type === 'result' && f.requestId === job.requestId).result, output)
}
console.log('OK', valid.length, 'valid,', invalid.length, 'invalid,', pairs.length, 'tools')
