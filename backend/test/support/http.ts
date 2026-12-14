import http from 'node:http'
import type { LogRecord } from '../../src/logging.js'

export interface HttpResponse {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

export interface CapturedLog {
  level: 'info' | 'warn' | 'error'
  record: LogRecord
}

export function request(
  base: string,
  path: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL(path, base),
      { method: options.method ?? 'GET', headers: options.headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

export async function waitForRequestLog(
  logs: CapturedLog[],
  requestId: string,
): Promise<LogRecord> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const entry = logs.find(
      (item) => item.record.event === 'http.request' && item.record.requestId === requestId,
    )
    if (entry !== undefined) return entry.record
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`Audit log not found for request ${requestId}`)
}
