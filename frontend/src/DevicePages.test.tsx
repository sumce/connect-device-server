import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { ApiError, createAccountApi, createMockApi, createMockTransport } from './accountApi'
import type { AccountApi } from './accountApi'

// jsdom does not implement the native dialog methods. Keep the real modal
// in production; model its open state only in this test environment.
if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) { this.setAttribute('open', '') },
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) { this.removeAttribute('open') },
  })
}

const credentials = { username: 'demo_user', password: 'Demo only 8675309!' }
const id = '10000000-0000-4000-8000-000000000001'
const problem = (code: string) => new ApiError({ code, message: '测试请求失败', requestId: 'test-request' })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

async function open(api: AccountApi, path = '/', signedIn = true) {
  if (signedIn) await api.login(credentials)
  window.history.replaceState(null, '', path)
  return render(<App api={api} />)
}

describe('设备页面', () => {
  it('renders loading and empty states and distinguishes all device connection states', async () => {
    const api = createMockApi({ demoDevices: [] })
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const view = await open({ ...api, listDevices: async () => { await gate; return api.listDevices() } })
    expect(await screen.findByText('正在加载设备…')).toBeInTheDocument()
    release()
    expect(await screen.findByText(/还没有设备/)).toBeInTheDocument()
    view.unmount()
    await open(createMockApi())
    const online = await screen.findByRole('link', { name: '书房电脑' })
    expect(within(online.closest('li')!).getByText('在线')).toBeInTheDocument()
    expect(within(screen.getByRole('link', { name: '工作笔记本' }).closest('li')!).getByText('离线')).toBeInTheDocument()
    expect(within(screen.getByRole('link', { name: '测试主机' }).closest('li')!).getByText('从未连接')).toBeInTheDocument()
  })

  it('renames then confirms unpair and refreshes the list', async () => {
    const api = createMockApi()
    await open(api)
    fireEvent.click(await screen.findByRole('link', { name: '书房电脑' }))
    await screen.findByText(id)
    fireEvent.change(screen.getByLabelText('新设备名称'), { target: { value: ' bad' } })
    fireEvent.click(screen.getByRole('button', { name: '保存名称' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('INVALID_INPUT')
    fireEvent.change(screen.getByLabelText('新设备名称'), { target: { value: '新的名称' } })
    fireEvent.click(screen.getByRole('button', { name: '保存名称' }))
    await screen.findByText('设备名称已更新。')
    expect(screen.getByText('新的名称')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '返回设备列表' }))
    fireEvent.click(await screen.findByRole('link', { name: '新的名称' }))
    await screen.findByText(id)
    fireEvent.click(screen.getByRole('button', { name: '解绑设备' }))
    const dialog = await screen.findByRole('dialog', { name: '确认解绑设备' })
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(dialog).not.toBeVisible()
    expect(await api.getDevice(id)).toMatchObject({ name: '新的名称' })
    fireEvent.click(screen.getByRole('button', { name: '解绑设备' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '确认解绑' }))
    await screen.findByText('已配对 2 / 100 台设备')
    expect(screen.queryByRole('link', { name: '新的名称' })).not.toBeInTheDocument()
  })

  it('protects detail routes and displays 404 and 401 without leaking device data', async () => {
    const api = createMockApi()
    const view = await open(api, '/devices/' + id, false)
    await screen.findByRole('heading', { name: '登录' })
    expect(window.location.pathname).toBe('/login')
    view.unmount()
    const other = { username: 'other_user', password: credentials.password }
    await api.register(other)
    await api.login(other)
    const detail = await open(api, '/devices/' + id, false)
    expect(await screen.findByRole('alert')).toHaveTextContent('NOT_FOUND')
    expect(screen.queryByText('书房电脑')).not.toBeInTheDocument()
    detail.unmount()
    await open({ ...api, listDevices: async () => { throw problem('SESSION_REQUIRED') } })
    const error = await screen.findByRole('alert')
    expect(error).toHaveTextContent('SESSION_REQUIRED')
    expect(error).toHaveTextContent('test-request')
    fireEvent.click(screen.getByRole('button', { name: '重新登录' }))
    await screen.findByRole('heading', { name: '登录' })
  })

  it('shows and masks pairing code, regenerates and cancels with no persisted code', async () => {
    const transport = createMockTransport()
    const api = createAccountApi(transport)
    await open(api)
    await screen.findByRole('link', { name: '书房电脑' })
    const local = { ...localStorage }
    const session = { ...sessionStorage }
    fireEvent.click(screen.getByRole('button', { name: '添加设备' }))
    const field = await screen.findByLabelText('配对码')
    const first = (field as HTMLInputElement).value
    expect(field).toHaveAttribute('type', 'password')
    expect(screen.getByRole('timer')).toHaveTextContent('5:00')
    fireEvent.click(screen.getByRole('button', { name: '显示配对码' }))
    expect(field).toHaveAttribute('type', 'text')
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))
    await waitFor(() => expect(screen.getByLabelText('配对码')).not.toHaveValue(first))
    const second = (screen.getByLabelText('配对码') as HTMLInputElement).value
    await expect(transport.redeemPairing({ code: first, name: '电脑', platform: 'linux' })).rejects.toMatchObject({ problem: { code: 'PAIRING_INVALID' } })
    fireEvent.click(screen.getByRole('button', { name: '取消配对' }))
    await screen.findByText('已取消配对。')
    expect(screen.queryByLabelText('配对码')).not.toBeInTheDocument()
    await expect(transport.redeemPairing({ code: second, name: '电脑', platform: 'linux' })).rejects.toMatchObject({ problem: { code: 'PAIRING_INVALID' } })
    expect({ ...localStorage }).toEqual(local)
    expect({ ...sessionStorage }).toEqual(session)
  })

  it('polls every 3 seconds only while visible and active, detects redemption and stops on leaving', async () => {
    const transport = createMockTransport()
    const api = createAccountApi(transport)
    const listDevices = vi.fn(api.listDevices)
    const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const view = await open({ ...api, listDevices })
    await screen.findByRole('link', { name: '书房电脑' })
    vi.useFakeTimers()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '添加设备' })) })
    const code = (screen.getByLabelText('配对码') as HTMLInputElement).value
    const calls = listDevices.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(listDevices).toHaveBeenCalledTimes(calls + 1)
    await act(async () => { visibility.mockReturnValue(true); fireEvent(document, new Event('visibilitychange')) })
    await act(async () => { await vi.advanceTimersByTimeAsync(9000) })
    expect(listDevices).toHaveBeenCalledTimes(calls + 1)
    await transport.redeemPairing({ code, name: '配对成功的电脑', platform: 'linux' })
    await act(async () => { visibility.mockReturnValue(false); fireEvent(document, new Event('visibilitychange')) })
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(screen.getByRole('link', { name: '配对成功的电脑' })).toBeInTheDocument()
    expect(screen.queryByLabelText('配对码')).not.toBeInTheDocument()
    expect(screen.getByText('配对成功，设备列表已更新。')).toBeInTheDocument()
    const done = listDevices.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(9000) })
    expect(listDevices).toHaveBeenCalledTimes(done)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '添加设备' })) })
    await act(async () => { fireEvent.click(screen.getByRole('link', { name: '书房电脑' })) })
    expect(screen.queryByLabelText('配对码')).not.toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(9000) })
    expect(listDevices).toHaveBeenCalledTimes(done)
    view.unmount()
  })

  it('expires according to expiresAt, stops polling, and permits new generation', async () => {
    const api = createMockApi()
    const listDevices = vi.fn(api.listDevices)
    const createPairing = async () => ({ code: 'K7TVM2QN6R', expiresAt: new Date(Date.now() + 5000).toISOString() })
    await open({ ...api, listDevices, createPairing })
    await screen.findByRole('link', { name: '书房电脑' })
    vi.useFakeTimers()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '添加设备' })) })
    expect(screen.getByRole('timer')).toHaveTextContent('0:05')
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(screen.getByRole('alert')).toHaveTextContent('PAIRING_INVALID')
    expect(screen.queryByLabelText('配对码')).not.toBeInTheDocument()
    const done = listDevices.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(9000) })
    expect(listDevices).toHaveBeenCalledTimes(done)
    expect(screen.getByRole('button', { name: '重新生成' })).toBeEnabled()
  })

  it('displays server Problem errors and supports retry without automatic write replay', async () => {
    const api = createMockApi()
    const listDevices = vi.fn(api.listDevices).mockRejectedValueOnce(problem('UNAVAILABLE'))
    const createPairing = vi.fn(api.createPairing).mockRejectedValueOnce(problem('LIMIT_REACHED'))
    await open({ ...api, listDevices, createPairing })
    expect(await screen.findByRole('alert')).toHaveTextContent('UNAVAILABLE')
    fireEvent.click(screen.getByRole('button', { name: '重试设备列表' }))
    await screen.findByRole('link', { name: '书房电脑' })
    fireEvent.click(screen.getByRole('button', { name: '添加设备' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('LIMIT_REACHED')
    expect(screen.getByRole('alert')).toHaveTextContent('test-request')
    expect(createPairing).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))
    expect(await screen.findByLabelText('配对码')).toBeInTheDocument()
  })
})
