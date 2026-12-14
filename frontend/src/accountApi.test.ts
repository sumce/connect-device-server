import { describe, expect, it, vi } from 'vitest'
import { createAccountApi, createMockApi, createMockTransport, validPassword } from './accountApi'

const credentials = { username: 'demo_user', password: 'Demo only 8675309!' }
const demoCode = 'X'.repeat(42) + 'A'
const newPassword = 'New demo password #21'

describe('mock API contract', () => {
  it('uses the frozen paths, methods, headers and credentials without calling fetch', async () => {
    const transport = vi.fn(createMockTransport())
    const api = createAccountApi(transport)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      expect(await api.getConfig()).toMatchObject({ registrationOpen: true, fileSharingEnabled: false })
      await api.register({ username: 'new_user', password: credentials.password })
      await api.login(credentials)
      expect(await api.getMe()).toMatchObject({ username: credentials.username })
      await api.logout()
      await api.recover({ username: credentials.username, recoveryCode: demoCode, newPassword })
      expect(transport.mock.calls.map(([request]) => [request.method, new URL(request.url).pathname])).toEqual([
        ['GET', '/api/v1/config'], ['POST', '/api/v1/auth/register'], ['POST', '/api/v1/auth/login'],
        ['GET', '/api/v1/me'], ['POST', '/api/v1/auth/logout'], ['POST', '/api/v1/auth/recover'],
      ])
      for (const [request] of transport.mock.calls) {
        expect(request.credentials).toBe('include')
        expect(request.headers.get('X-Connect-Device')).toBe('1')
      }
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('validates Unicode code points and preserves password spaces', async () => {
    const api = createMockApi()
    expect(validPassword('😀'.repeat(14))).toBe(false)
    expect(validPassword('😀'.repeat(128))).toBe(true)
    expect(validPassword('😀'.repeat(129))).toBe(false)
    const password = ' ' + '😀'.repeat(15) + ' '
    await api.register({ username: 'Space_User', password })
    await expect(api.login({ username: 'SPACE_USER', password: password.trim() })).rejects.toMatchObject({ problem: { code: 'INVALID_CREDENTIALS' } })
    await expect(api.login({ username: 'space_user', password })).resolves.toMatchObject({ username: 'Space_User' })
    await expect(api.register({ username: 'bad name', password })).rejects.toMatchObject({ problem: { code: 'INVALID_INPUT', requestId: expect.any(String) } })
  })

  it('rotates the recovery code, revokes the session, and allows only the new password/code', async () => {
    const api = createMockApi()
    await api.login(credentials)
    const result = await api.recover({ username: credentials.username, recoveryCode: demoCode, newPassword })
    expect(result.recoveryCode).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(result.recoveryCode).not.toBe(demoCode)
    await expect(api.getMe()).rejects.toMatchObject({ problem: { code: 'SESSION_REQUIRED' } })
    await expect(api.login(credentials)).rejects.toMatchObject({ problem: { code: 'INVALID_CREDENTIALS' } })
    await expect(api.recover({ username: credentials.username, recoveryCode: demoCode, newPassword })).rejects.toMatchObject({ problem: { code: 'RECOVERY_INVALID' } })
    await expect(api.login({ ...credentials, password: newPassword })).resolves.toMatchObject({ username: credentials.username })
    await expect(api.recover({ username: credentials.username, recoveryCode: result.recoveryCode, newPassword: credentials.password })).resolves.toHaveProperty('recoveryCode')
    await expect(api.logout()).resolves.toBeUndefined()
    await expect(api.logout()).resolves.toBeUndefined()
  })

  it('keeps mock state in memory and treats a new runtime as anonymous', async () => {
    const api = createMockApi()
    const oldLocal = { ...localStorage }
    const oldSession = { ...sessionStorage }
    await api.login(credentials)
    await api.register({ username: 'memory_user', password: credentials.password })
    await expect(createMockApi().getMe()).rejects.toMatchObject({ problem: { code: 'SESSION_REQUIRED' } })
    expect({ ...localStorage }).toEqual(oldLocal)
    expect({ ...sessionStorage }).toEqual(oldSession)
    await api.logout()
  })
})
