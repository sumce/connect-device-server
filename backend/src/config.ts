import { readFileSync } from 'node:fs'
import { URL } from 'node:url'

export type RegistrationMode = 'open' | 'first' | 'closed'

export interface Config {
  publicUrl: string
  registration: RegistrationMode
  trustProxyHops: number
  auditRetentionDays: number
  db: {
    host: string
    port: number
    name: string
    user: string
    password: string
    poolMax: number
  }
  secrets: {
    oauthClientSecret: string
    pairingHmacKey: string
  }
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const raw = env[name]
  if (raw === undefined) return undefined
  const value = raw.trim()
  return value === '' ? undefined : value
}

function parsePublicUrl(env: NodeJS.ProcessEnv): string {
  const raw = envValue(env, 'PUBLIC_URL')
  if (raw === undefined) throw new ConfigError('PUBLIC_URL is required')

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new ConfigError('PUBLIC_URL must be a valid absolute URL')
  }

  if (url.username !== '' || url.password !== '') {
    throw new ConfigError('PUBLIC_URL must not contain credentials')
  }

  const https = url.protocol === 'https:'
  const localHttp = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
  if (!https && !localHttp) {
    throw new ConfigError('PUBLIC_URL must be an HTTPS origin (HTTP is allowed only for localhost)')
  }

  if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || raw.includes('?') || raw.includes('#')) {
    throw new ConfigError('PUBLIC_URL must not include a path, query, or fragment')
  }

  return url.origin
}

function parseRegistration(env: NodeJS.ProcessEnv): RegistrationMode {
  const value = envValue(env, 'REGISTRATION') ?? 'first'
  if (value === 'open' || value === 'first' || value === 'closed') return value
  throw new ConfigError('REGISTRATION must be one of: open, first, closed')
}

function parseInteger(
  env: NodeJS.ProcessEnv,
  name: string,
  options: { defaultValue: number; min: number; max?: number },
): number {
  const raw = envValue(env, name)
  if (raw === undefined) return options.defaultValue
  if (!/^\d+$/.test(raw)) throw new ConfigError(`${name} must be an integer`)

  const value = Number(raw)
  if (!Number.isSafeInteger(value)) throw new ConfigError(`${name} must be an integer`)
  if (value < options.min || (options.max !== undefined && value > options.max)) {
    const range = options.max !== undefined
      ? `between ${options.min} and ${options.max}`
      : `at least ${options.min}`
    throw new ConfigError(`${name} must be ${range}`)
  }
  return value
}

function readSecretFile(env: NodeJS.ProcessEnv, name: string): string {
  const path = envValue(env, name)
  if (path === undefined) throw new ConfigError(`${name} is required`)

  let content: string
  try {
    content = readFileSync(path, 'utf8')
  } catch {
    throw new ConfigError(`${name} is not readable: ${path}`)
  }

  content = content.replace(/\r?\n$/, '')
  if (content.trim() === '') throw new ConfigError(`${name} is empty: ${path}`)
  return content
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    publicUrl: parsePublicUrl(env),
    registration: parseRegistration(env),
    trustProxyHops: parseInteger(env, 'TRUST_PROXY_HOPS', { defaultValue: 0, min: 0 }),
    auditRetentionDays: parseInteger(env, 'AUDIT_RETENTION_DAYS', { defaultValue: 30, min: 1 }),
    db: {
      host: envValue(env, 'DB_HOST') ?? 'db',
      port: parseInteger(env, 'DB_PORT', { defaultValue: 5432, min: 1, max: 65535 }),
      name: envValue(env, 'DB_NAME') ?? 'connect',
      user: envValue(env, 'DB_USER') ?? 'connect_app',
      password: readSecretFile(env, 'DB_PASSWORD_FILE'),
      poolMax: parseInteger(env, 'DB_POOL_MAX', { defaultValue: 10, min: 1 }),
    },
    secrets: {
      oauthClientSecret: readSecretFile(env, 'OAUTH_CLIENT_SECRET_FILE'),
      pairingHmacKey: readSecretFile(env, 'PAIRING_HMAC_KEY_FILE'),
    },
  }
}
