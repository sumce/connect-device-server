// Browser-only mock. No network requests or browser persistence.
// Replace the transport when the real API is ready; keep the client contract.
export type User = { id: string; username: string; createdAt: string }
export type Config = { registrationOpen: boolean; mcpUrl: string; fileSharingEnabled: boolean }
export type Credentials = { username: string; password: string }
export type Recover = { username: string; recoveryCode: string; newPassword: string }
export type NewRecovery = { recoveryCode: string }
export type Registration = NewRecovery & { user: User }
export type Problem = { code: string; message: string; requestId: string }

export class ApiError extends Error {
  readonly problem: Problem
  constructor(problem: Problem) {
    super(problem.message)
    this.problem = problem
  }
}

export interface AccountApi {
  getConfig(): Promise<Config>
  register(input: Credentials): Promise<Registration>
  login(input: Credentials): Promise<User>
  logout(): Promise<void>
  recover(input: Recover): Promise<NewRecovery>
  getMe(): Promise<User>
}

export const validUsername = (value: string) =>
  /^[A-Za-z0-9_][A-Za-z0-9_.-]{2,31}$/.test(value) && !/\s/.test(value)
export const validPassword = (value: string) => {
  const length = [...value].length
  return length >= 15 && length <= 128
}
export const validRecoveryCode = (value: string) =>
  value.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(value)

type Transport = (request: Request) => Promise<Response>

export function createAccountApi(transport: Transport): AccountApi {
  async function call<T>(path: string, method = 'GET', body?: Credentials | Recover): Promise<T> {
    const request = new Request(new URL('/api/v1' + path, window.location.origin), {
      method,
      credentials: 'include',
      headers: {
        'X-Connect-Device': '1',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const response = await transport(request)
    if (!response.ok) throw new ApiError(await response.json() as Problem)
    if (response.status === 204) return undefined as T
    return await response.json() as T
  }
  return {
    getConfig: () => call('/config'),
    register: (input) => call('/auth/register', 'POST', input),
    login: (input) => call('/auth/login', 'POST', input),
    logout: () => call('/auth/logout', 'POST'),
    recover: (input) => call('/auth/recover', 'POST', input),
    getMe: () => call('/me'),
  }
}

const demoUser: User = {
  id: '90000000-0000-4000-8000-000000000001',
  username: 'demo_user',
  createdAt: '2026-12-14T08:00:00Z',
}

type Account = { user: User; password: string; recoveryCode: string }

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function problem(status: number, code: string, message: string) {
  return Response.json({ code, message, requestId: crypto.randomUUID() }, { status })
}

export function createMockTransport(options: { registrationOpen?: boolean } = {}): Transport {
  const config: Config = {
    registrationOpen: options.registrationOpen ?? true,
    mcpUrl: 'https://connect.example.com/mcp',
    fileSharingEnabled: false,
  }
  // Simulated server memory, separate from the UI's session state. A full reload
  // resets the mock (including the simulated cookie); remounts re-query /me.
  const accounts = new Map<string, Account>([['demo_user', {
    user: demoUser,
    password: 'Demo only 8675309!',
    recoveryCode: 'X'.repeat(42) + 'A',
  }]])
  let session: string | null = null
  return async (request) => {
    const path = new URL(request.url).pathname
    if (request.credentials !== 'include' || request.headers.get('X-Connect-Device') !== '1') {
      return problem(403, 'ORIGIN_REJECTED', '请求来源不受信任。')
    }
    if (request.method === 'GET') {
      if (path === '/api/v1/config') return Response.json(config)
      if (path === '/api/v1/me') {
        const account = session ? accounts.get(session) : undefined
        return account ? Response.json(account.user) : problem(401, 'SESSION_REQUIRED', '请先登录。')
      }
    }
    if (request.method === 'POST') {
      if (path === '/api/v1/auth/logout') {
        session = null
        return new Response(null, { status: 204 })
      }
      if (path === '/api/v1/auth/register' && !config.registrationOpen) {
        return problem(403, 'REGISTRATION_CLOSED', '注册已关闭。')
      }
      if (['/api/v1/auth/register', '/api/v1/auth/login', '/api/v1/auth/recover'].includes(path)) {
        const input = await request.json() as Partial<Credentials & Recover> | null
        const username = typeof input?.username === 'string' ? input.username : ''
        const key = username.toLowerCase()
        const account = accounts.get(key)
        if (path === '/api/v1/auth/recover') {
          if (!validUsername(username) || !input || typeof input.newPassword !== 'string' ||
            !validPassword(input.newPassword) || typeof input.recoveryCode !== 'string' ||
            !validRecoveryCode(input.recoveryCode) || !account || account.recoveryCode !== input.recoveryCode) {
            return problem(400, 'RECOVERY_INVALID', '无法恢复账号，请检查用户名和恢复码。')
          }
          account.password = input.newPassword
          account.recoveryCode = newCode()
          session = null
          return Response.json({ recoveryCode: account.recoveryCode })
        }
        if (!validUsername(username) || typeof input?.password !== 'string' || !validPassword(input.password)) {
          return problem(400, 'INVALID_INPUT', '请求参数格式错误。')
        }
        if (path === '/api/v1/auth/login') {
          if (!account || account.password !== input.password) {
            return problem(401, 'INVALID_CREDENTIALS', '用户名或密码有误。')
          }
          session = key
          return Response.json(account.user)
        }
        if (account) return problem(409, 'NAME_TAKEN', '该用户名已注册。')
        const user = { id: crypto.randomUUID(), username, createdAt: new Date().toISOString() }
        const recoveryCode = newCode()
        accounts.set(key, { user, password: input.password, recoveryCode })
        return Response.json({ user, recoveryCode }, { status: 201 })
      }
    }
    return problem(404, 'NOT_FOUND', '资源不存在。')
  }
}

export const createMockApi = (options?: { registrationOpen?: boolean }) =>
  createAccountApi(createMockTransport(options))

export const mockApi = createMockApi()
