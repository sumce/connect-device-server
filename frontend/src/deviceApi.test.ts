import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAccountApi, createMockApi, createMockTransport } from './accountApi'
import type { Device } from './accountApi'

const credentials = { username: 'demo_user', password: 'Demo only 8675309!' }
const id = '10000000-0000-4000-8000-000000000001'
const redeem = { name: '新电脑', platform: 'linux' as const }
afterEach(() => vi.restoreAllMocks())

describe('设备与配对 mock 契约', () => {
  it('uses the correct web methods, header, credentials and paths', async () => {
    const transport = vi.fn(createMockTransport())
    const api = createAccountApi(transport)
    await api.login(credentials)
    transport.mockClear()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect((await api.listDevices()).items).toHaveLength(3)
    await api.getDevice(id)
    const updated = await api.renameDevice(id, '新的名称')
    expect(updated).toMatchObject({ id, name: '新的名称' })
    await api.unpairDevice(id)
    await api.createPairing()
    await api.cancelPairing()
    expect(transport.mock.calls.map(([request]) => [request.method, new URL(request.url).pathname])).toEqual([
      ['GET', '/api/v1/devices'], ['GET', '/api/v1/devices/' + id],
      ['PATCH', '/api/v1/devices/' + id], ['DELETE', '/api/v1/devices/' + id],
      ['POST', '/api/v1/pairings'], ['DELETE', '/api/v1/pairings/current'],
    ])
    for (const [request] of transport.mock.calls) {
      expect(request.headers.get('X-Connect-Device')).toBe('1')
      expect(request.credentials).toBe('include')
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('requires a session and returns 404 for another account’s device', async () => {
    const api = createMockApi()
    for (const result of await Promise.allSettled([
      api.listDevices(), api.getDevice(id), api.renameDevice(id, 'x'), api.unpairDevice(id),
      api.createPairing(), api.cancelPairing(),
    ])) expect(result).toMatchObject({ status: 'rejected', reason: { problem: { code: 'SESSION_REQUIRED' } } })
    const other = { username: 'other_user', password: credentials.password }
    await api.register(other)
    await api.login(other)
    expect(await api.listDevices()).toEqual({ items: [] })
    for (const result of await Promise.allSettled([api.getDevice(id), api.renameDevice(id, 'x'), api.unpairDevice(id)])) {
      expect(result).toMatchObject({ status: 'rejected', reason: { problem: { code: 'NOT_FOUND', requestId: expect.any(String) } } })
    }
    await api.logout()
    await api.login(credentials)
    expect(await api.getDevice(id)).toMatchObject({ name: '书房电脑' })
    await expect(api.renameDevice(id, ' 前导空格')).rejects.toMatchObject({ problem: { code: 'INVALID_INPUT' } })
    await expect(api.renameDevice(id, '😀'.repeat(65))).rejects.toMatchObject({ problem: { code: 'INVALID_INPUT' } })
    await api.unpairDevice(id)
    await expect(api.getDevice(id)).rejects.toMatchObject({ problem: { code: 'NOT_FOUND' } })
  })

  it('rotates, cancels, expires and consumes codes only once, without a web session for redemption', async () => {
    const transport = createMockTransport()
    const api = createAccountApi(transport)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    await api.login(credentials)
    const first = await api.createPairing()
    expect(first.code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/)
    expect(Date.parse(first.expiresAt) - Date.now()).toBe(300_000)
    const second = await api.createPairing()
    expect(second.code).not.toBe(first.code)
    await expect(transport.redeemPairing({ ...redeem, code: first.code })).rejects.toMatchObject({ problem: { code: 'PAIRING_INVALID' } })
    await api.cancelPairing()
    await api.cancelPairing()
    await expect(transport.redeemPairing({ ...redeem, code: second.code })).rejects.toMatchObject({ problem: { code: 'PAIRING_INVALID' } })
    const expiring = await api.createPairing()
    clock.mockReturnValue(Date.parse(expiring.expiresAt))
    await expect(transport.redeemPairing({ ...redeem, code: expiring.code })).rejects.toMatchObject({ problem: { code: 'PAIRING_INVALID' } })
    const active = await api.createPairing()
    await api.logout()
    const results = await Promise.allSettled([
      transport.redeemPairing({ ...redeem, code: active.code }),
      transport.redeemPairing({ ...redeem, code: active.code }),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ problem: expect.objectContaining({ code: 'PAIRING_INVALID' }) }) }),
    ])
    await api.login(credentials)
    const items = (await api.listDevices()).items
    expect(items).toHaveLength(4)
    expect(items.find((item) => item.name === redeem.name)).toMatchObject({ online: false, lastSeenAt: null })
    expect(JSON.stringify(items)).not.toContain('deviceToken')
  })

  it('enforces the 100-device limit', async () => {
    const demoDevices: Device[] = Array.from({ length: 100 }, (_, index) => ({
      id: crypto.randomUUID(), name: '设备' + index, platform: 'other', online: false, lastSeenAt: null, fileSharing: false,
    }))
    const api = createMockApi({ demoDevices })
    await api.login(credentials)
    await expect(api.createPairing()).rejects.toMatchObject({ problem: { code: 'LIMIT_REACHED' } })
    await api.unpairDevice(demoDevices[0].id)
    await expect(api.createPairing()).resolves.toHaveProperty('code')
  })
})
