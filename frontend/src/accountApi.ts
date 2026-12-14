// Browser-only mock. No network requests or browser persistence.
// Replace the transport when the real API is ready; keep the client contract.
export type User = { id: string; username: string; createdAt: string }
export type Config = { registrationOpen: boolean; mcpUrl: string; fileSharingEnabled: boolean }
export type Credentials = { username: string; password: string }
export type Recover = { username: string; recoveryCode: string; newPassword: string }
export type NewRecovery = { recoveryCode: string }
export type Registration = NewRecovery & { user: User }
export type Platform = 'windows' | 'macos' | 'linux' | 'other'
export type Device = { id: string; name: string; platform: Platform; online: boolean; lastSeenAt: string | null; fileSharing: boolean }
export type Pairing = { code: string; expiresAt: string }
export type RedeemPairing = { code: string; name: string; platform: Platform }
export type DeviceCredentials = { deviceId: string; deviceToken: string; websocketUrl: string }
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
  listDevices(): Promise<{ items: Device[] }>
  getDevice(id: string): Promise<Device>
  renameDevice(id: string, name: string): Promise<Device>
  unpairDevice(id: string): Promise<void>
  createPairing(): Promise<Pairing>
  cancelPairing(): Promise<void>
}

export const validUsername = (value: string) =>
  /^[A-Za-z0-9_][A-Za-z0-9_.-]{2,31}$/.test(value) && !/\s/.test(value)
export const validPassword = (value: string) => {
  const length = [...value].length
  return length >= 15 && length <= 128
}
export const validRecoveryCode = (value: string) =>
  value.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(value)

export const validDeviceName = (value: string) =>
  [...value].length >= 1 && [...value].length <= 64 &&
  value === value.trim() && [...value].every((character) => {
    const code = character.charCodeAt(0)
    return code >= 32 && code !== 127
  })

type Transport = (request: Request) => Promise<Response>

export function createAccountApi(transport: Transport): AccountApi {
  async function call<T>(path: string, method = 'GET', body?: Credentials | Recover | { name: string }): Promise<T> {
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
    listDevices: () => call('/devices'),
    getDevice: (id) => call('/devices/' + encodeURIComponent(id)),
    renameDevice: (id, name) => call('/devices/' + encodeURIComponent(id), 'PATCH', { name }),
    unpairDevice: (id) => call('/devices/' + encodeURIComponent(id), 'DELETE'),
    createPairing: () => call('/pairings', 'POST'),
    cancelPairing: () => call('/pairings/current', 'DELETE'),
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

export type MockOptions = { registrationOpen?: boolean; demoDevices?: Device[] }
type MockTransport = Transport & {
  // Test / mock-client hook, not a web API operation or a real network call.
  redeemPairing(input: RedeemPairing): Promise<DeviceCredentials>
}

const demoDevices: Device[] = [
  { id: '10000000-0000-4000-8000-000000000001', name: '书房电脑', platform: 'windows', online: true, lastSeenAt: '2026-12-14T08:00:00Z', fileSharing: false },
  { id: '10000000-0000-4000-8000-000000000002', name: '工作笔记本', platform: 'macos', online: false, lastSeenAt: '2026-12-14T07:00:00Z', fileSharing: false },
  { id: '10000000-0000-4000-8000-000000000003', name: '测试主机', platform: 'linux', online: false, lastSeenAt: null, fileSharing: false },
]

export function createMockTransport(options: MockOptions = {}): MockTransport {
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
  const devices = new Map<string, Device[]>([['demo_user', (options.demoDevices ?? demoDevices).map((device) => ({ ...device }))]])
  const pairings = new Map<string, Pairing>()
  const issuedCodes = new Set<string>()
  const pairingError = () => problem(400, 'PAIRING_INVALID', '配对码无效或已过期，请重新生成。')
  const limitError = () => problem(409, 'LIMIT_REACHED', '已达到设备上限。')
  const itemsFor = (owner: string) => {
    let items = devices.get(owner)
    if (!items) { items = []; devices.set(owner, items) }
    return items
  }
  function generatePairing(): Pairing {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    let code: string
    do {
      code = Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => alphabet[byte % 32]).join('')
    } while (issuedCodes.has(code))
    issuedCodes.add(code)
    return { code, expiresAt: new Date(Date.now() + 300_000).toISOString() }
  }
  let session: string | null = null
  const transport: Transport = async (request) => {
    const path = new URL(request.url).pathname
    if (request.credentials !== 'include' || request.headers.get('X-Connect-Device') !== '1') {
      return problem(403, 'ORIGIN_REJECTED', '请求来源不受信任。')
    }
    if (path === '/api/v1/devices' || path.startsWith('/api/v1/devices/') ||
        path === '/api/v1/pairings' || path === '/api/v1/pairings/current') {
      if (!session) return problem(401, 'SESSION_REQUIRED', '请先登录。')
      const owner = session
      const items = itemsFor(owner)
      if (path === '/api/v1/pairings' && request.method === 'POST') {
        if (items.length >= 100) return limitError()
        const pairing = generatePairing()
        pairings.set(owner, pairing)
        return Response.json(pairing, { status: 201 })
      }
      if (path === '/api/v1/pairings/current' && request.method === 'DELETE') {
        pairings.delete(owner)
        return new Response(null, { status: 204 })
      }
      if (path === '/api/v1/devices' && request.method === 'GET') return Response.json({ items })
      if (path.startsWith('/api/v1/devices/')) {
        const id = path.slice('/api/v1/devices/'.length)
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) {
          return problem(400, 'INVALID_INPUT', '请求参数格式错误。')
        }
        const device = items.find((item) => item.id === id)
        if (!device) return problem(404, 'NOT_FOUND', '资源不存在或对当前用户不可见')
        if (request.method === 'GET') return Response.json(device)
        if (request.method === 'PATCH') {
          const input = await request.json() as { name?: unknown } | null
          if (typeof input?.name !== 'string' || !validDeviceName(input.name)) {
            return problem(400, 'INVALID_INPUT', '请求参数格式错误。')
          }
          device.name = input.name
          return Response.json(device)
        }
        if (request.method === 'DELETE') {
          items.splice(items.indexOf(device), 1)
          return new Response(null, { status: 204 })
        }
      }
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
          pairings.delete(key)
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
  return Object.assign(transport, {
    async redeemPairing(input: RedeemPairing): Promise<DeviceCredentials> {
      const match = [...pairings].find(([, pairing]) => pairing.code === input.code)
      if (!match || Date.parse(match[1].expiresAt) <= Date.now() || !validDeviceName(input.name) ||
        !['windows', 'macos', 'linux', 'other'].includes(input.platform)) {
        throw new ApiError(await pairingError().json() as Problem)
      }
      const [owner] = match
      const items = itemsFor(owner)
      if (items.length >= 100) throw new ApiError(await limitError().json() as Problem)
      // Consume before any await on the successful path; concurrent attempts cannot reuse.
      pairings.delete(owner)
      const device: Device = { id: crypto.randomUUID(), name: input.name, platform: input.platform, online: false, lastSeenAt: null, fileSharing: false }
      items.push(device)
      return { deviceId: device.id, deviceToken: newCode(), websocketUrl: 'wss://connect.example.com/ws/v1/device' }
    },
  })
}

export const createMockApi = (options?: MockOptions) =>
  createAccountApi(createMockTransport(options))

export const mockApi = createMockApi()
