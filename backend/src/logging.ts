export type LogRecord = Record<string, unknown>

export interface Logger {
  info(record: LogRecord): void
  warn(record: LogRecord): void
  error(record: LogRecord): void
}

export function describeError(error: unknown): LogRecord {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code
    return {
      errorName: error.name,
      ...(typeof code === 'string' ? { errorCode: code } : {}),
    }
  }
  return { errorName: typeof error }
}

function write(stream: NodeJS.WriteStream, level: string, record: LogRecord): void {
  const time = new Date().toISOString()
  stream.write(`${JSON.stringify({ ...record, time, level })}\n`)
}

export function createJsonLogger(): Logger {
  return {
    info: (record) => write(process.stdout, 'info', record),
    warn: (record) => write(process.stdout, 'warn', record),
    error: (record) => write(process.stderr, 'error', record),
  }
}
