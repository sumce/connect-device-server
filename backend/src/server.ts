import { createApp } from './app.js'
import { loadConfig, type Config } from './config.js'
import { createDatabase } from './database.js'
import { createJsonLogger, describeError } from './logging.js'

const PORT = 3000

async function main(): Promise<void> {
  const logger = createJsonLogger()
  let config: Config
  try {
    config = loadConfig(process.env)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown configuration error'
    process.stderr.write(`Configuration error: ${message}\n`)
    process.exitCode = 1
    return
  }

  const db = createDatabase(config.db, logger)
  const app = createApp({ config, db, logger })
  const server = app.listen(PORT, () => {
    logger.info({ event: 'server.started', port: PORT })
  })

  server.on('error', (error) => {
    logger.error({ event: 'server.error', ...describeError(error) })
    process.exitCode = 1
    void db.close().catch(() => undefined)
  })

  let closing = false
  const shutdown = (signal: NodeJS.Signals): void => {
    if (closing) return
    closing = true
    logger.info({ event: 'server.stopping', signal })
    server.close(() => {
      void db.close().then(
        () => process.exit(0),
        () => process.exit(1),
      )
    })
    setTimeout(() => process.exit(1), 10_000).unref()
  }

  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}

void main()
