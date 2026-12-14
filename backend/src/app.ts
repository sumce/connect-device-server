import { randomUUID } from 'node:crypto'
import express, {
  type ErrorRequestHandler,
  type Express,
  type RequestHandler,
} from 'express'
import helmet from 'helmet'
import type { Config } from './config.js'
import { HttpProblem } from './errors.js'
import { createJsonLogger, describeError, type Logger } from './logging.js'
import { isPrivateAddress } from './network.js'

export interface ReadinessCheck {
  check(): Promise<void>
}

export interface AppDeps {
  config: Pick<Config, 'publicUrl' | 'trustProxyHops'>
  db: ReadinessCheck
  logger?: Logger
  configureRoutes?: (app: Express) => void
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const ORIGIN_REJECTED_MESSAGE = '请求来源校验失败。'

function isOriginExempt(path: string): boolean {
  if (path === '/api/v1/pairings/redeem') return true
  if (path === '/mcp' || path.startsWith('/mcp/')) return true
  if (path === '/ws/v1/device') return true
  if (path === '/oauth2' || path.startsWith('/oauth2/')) return true
  if (path === '/.well-known' || path.startsWith('/.well-known/')) return true
  return false
}

function originGuard(publicUrl: string): RequestHandler {
  return (req, _res, next) => {
    const isWrite = WRITE_METHODS.has(req.method)
    if (!isWrite && req.method !== 'OPTIONS') {
      next()
      return
    }
    if (isOriginExempt(req.path)) {
      next()
      return
    }
    if (req.method === 'OPTIONS') {
      next(new HttpProblem(403, 'ORIGIN_REJECTED', ORIGIN_REJECTED_MESSAGE))
      return
    }
    if (req.get('origin') !== publicUrl || req.get('x-connect-device') !== '1') {
      next(new HttpProblem(403, 'ORIGIN_REJECTED', ORIGIN_REJECTED_MESSAGE))
      return
    }
    next()
  }
}

const noStore: RequestHandler = (req, res, next) => {
  const path = req.path
  if (path === '/api/v1' || path.startsWith('/api/v1/') || path === '/oauth2' || path.startsWith('/oauth2/')) {
    res.setHeader('Cache-Control', 'no-store')
  }
  next()
}

function requestAudit(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const requestId = randomUUID()
    res.locals.requestId = requestId
    res.setHeader('X-Request-Id', requestId)
    const startedAt = process.hrtime.bigint()

    res.on('finish', () => {
      const status = res.statusCode
      const durationMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1000) / 1000
      const record: Record<string, unknown> = {
        event: 'http.request',
        requestId,
        method: req.method,
        path: req.path,
        status,
        durationMs,
      }
      const code = res.locals.problemCode
      if (typeof code === 'string') record.code = code

      if (status >= 500) logger.error(record)
      else if (status >= 400) logger.warn(record)
      else logger.info(record)
    })

    next()
  }
}

function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error, _req, res, next) => {
    if (res.headersSent) {
      next(error)
      return
    }

    const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : randomUUID()
    const problem = error instanceof HttpProblem
      ? error
      : new HttpProblem(500, 'INTERNAL_ERROR', '服务暂时不可用，请稍后重试。')

    res.locals.problemCode = problem.code
    if (!(error instanceof HttpProblem)) {
      logger.error({ event: 'http.error', requestId, ...describeError(error) })
    }

    res.status(problem.status).json({ code: problem.code, message: problem.message, requestId })
  }
}

export function createApp(deps: AppDeps): Express {
  const logger = deps.logger ?? createJsonLogger()
  const app = express()

  app.disable('x-powered-by')
  app.set('trust proxy', deps.config.trustProxyHops)

  app.use(requestAudit(logger))
  app.use(helmet())
  app.use(noStore)
  app.use(originGuard(deps.config.publicUrl))

  app.get('/health/ready', async (req, res) => {
    if (!isPrivateAddress(req.ip)) {
      res.status(403).end()
      return
    }
    try {
      await deps.db.check()
      res.status(200).json({ status: 'up' })
    } catch {
      res.status(503).json({ status: 'down' })
    }
  })

  deps.configureRoutes?.(app)

  app.use((_req, _res, next) => {
    next(new HttpProblem(404, 'NOT_FOUND', '资源不存在。'))
  })
  app.use(errorHandler(logger))

  return app
}
