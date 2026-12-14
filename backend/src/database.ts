import { Pool } from 'pg'
import type { Config } from './config.js'
import { describeError, type Logger } from './logging.js'

export interface Database {
  check(): Promise<void>
  close(): Promise<void>
}

export function createDatabase(config: Config['db'], logger: Logger): Database {
  const pool = new Pool({
    host: config.host,
    port: config.port,
    database: config.name,
    user: config.user,
    password: config.password,
    max: config.poolMax,
    connectionTimeoutMillis: 2000,
    idleTimeoutMillis: 30000,
    query_timeout: 2000,
  })

  pool.on('error', (error) => {
    logger.error({ event: 'database.idle_client', ...describeError(error) })
  })

  return {
    async check() {
      await pool.query('SELECT 1')
    },
    async close() {
      await pool.end()
    },
  }
}
