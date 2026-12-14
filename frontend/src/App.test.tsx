import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { createMockApi } from './accountApi'
import type { AccountApi } from './accountApi'

const password = 'Demo only 8675309!'
const newPassword = 'New demo password #21'
const demoCode = 'X'.repeat(42) + 'A'

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})
afterEach(() => cleanup())

async function open(api: AccountApi = createMockApi(), path = '/') {
  window.history.replaceState(null, '', path)
  return render(<App api={api} />)
}

function fill(username: string, value: string, mode: 'login' | 'register' | 'recover' = 'login', code = demoCode) {
  fireEvent.change(screen.getByLabelText('用户名', { exact: true }), { target: { value: username } })
  fireEvent.change(screen.getByLabelText(mode === 'recover' ? '新密码' : '密码', { exact: true }), { target: { value } })
  if (mode === 'recover') fireEvent.change(screen.getByLabelText('恢复码', { exact: true }), { target: { value: code } })
}

describe('账号页面与路由守卫', () => {
  it('redirects anonymous users and hides registration when closed', async () => {
    await open(createMockApi({ registrationOpen: false }))
    await screen.findByRole('heading', { name: '登录' })
    expect(window.location.pathname).toBe('/login')
    expect(screen.queryByRole('link', { name: '注册账号' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '找回密码' })).toBeInTheDocument()
  })

  it('rejects direct access to closed registration', async () => {
    await open(createMockApi({ registrationOpen: false }), '/register')
    expect(await screen.findByRole('alert')).toHaveTextContent('REGISTRATION_CLOSED')
    expect(screen.queryByRole('button', { name: '注册' })).not.toBeInTheDocument()
  })

  it('shows startup failure and supports an explicit retry', async () => {
    const api = createMockApi()
    const getConfig = vi.fn(api.getConfig).mockRejectedValueOnce(new Error('offline'))
    await open({ ...api, getConfig })
    expect(await screen.findByRole('alert')).toHaveTextContent('操作未完成')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await screen.findByRole('heading', { name: '登录' })
    expect(getConfig).toHaveBeenCalledTimes(2)
  })

  it('registers, masks the one-time code, requires acknowledgement and then logs in', async () => {
    const api = createMockApi()
    const view = await open(api)
    await screen.findByRole('heading', { name: '登录' })
    fireEvent.click(screen.getByRole('link', { name: '注册账号' }))
    fill('New_User', password, 'register')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    await screen.findByRole('heading', { name: '注册成功' })
    const code = screen.getByLabelText('新恢复码')
    expect(code).toHaveAttribute('type', 'password')
    expect((code as HTMLInputElement).value).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(screen.getByRole('button', { name: '前往登录' })).toBeDisabled()
    expect(await api.getMe().catch((error: unknown) => error)).toMatchObject({ problem: { code: 'SESSION_REQUIRED' } })
    fireEvent.click(screen.getByRole('button', { name: '显示恢复码' }))
    expect(code).toHaveAttribute('type', 'text')
    fireEvent.click(screen.getByRole('checkbox', { name: '我已保存恢复码' }))
    fireEvent.click(screen.getByRole('link', { name: '前往登录' }))
    await screen.findByRole('heading', { name: '登录' })
    expect(screen.queryByLabelText('新恢复码')).not.toBeInTheDocument()
    view.unmount()
    await open(api, '/register')
    await screen.findByRole('heading', { name: '注册' })
    expect(screen.queryByLabelText('新恢复码')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: '返回登录' }))
    fill('new_user', password)
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByRole('heading', { name: '管理台首页' })).toBeInTheDocument()
    expect(screen.getByText('New_User')).toBeInTheDocument()
  })

  it('discards an unacknowledged receipt on browser back and forward', async () => {
    await open()
    await screen.findByRole('heading', { name: '登录' })
    fireEvent.click(screen.getByRole('link', { name: '注册账号' }))
    fill('another_user', password, 'register')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    await screen.findByRole('heading', { name: '注册成功' })
    window.history.back()
    await screen.findByRole('heading', { name: '登录' })
    window.history.forward()
    await screen.findByRole('heading', { name: '注册' })
    expect(screen.queryByLabelText('新恢复码')).not.toBeInTheDocument()
  })

  it('shows validation, duplicate name and stale-config registration errors', async () => {
    const api = createMockApi()
    const view = await open(api, '/register')
    await screen.findByRole('heading', { name: '注册' })
    fill('ab', 'short', 'register')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    expect(screen.getByRole('alert')).toHaveTextContent('INVALID_INPUT')
    expect(screen.getByRole('alert')).toHaveFocus()
    fill('DEMO_USER', password, 'register')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('NAME_TAKEN'))
    view.unmount()
    await open({ ...createMockApi({ registrationOpen: false }), getConfig: api.getConfig }, '/register')
    await screen.findByRole('heading', { name: '注册' })
    fill('new_user', password, 'register')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('REGISTRATION_CLOSED')
  })

  it('uses a uniform login error for wrong password and unknown username', async () => {
    await open()
    await screen.findByRole('heading', { name: '登录' })
    fill('demo_user', newPassword)
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('用户名或密码有误。')
    expect(screen.getByRole('alert')).toHaveTextContent('INVALID_CREDENTIALS')
    fill('unknown_user', newPassword)
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('用户名或密码有误。')
    expect(screen.getByRole('alert')).toHaveTextContent('INVALID_CREDENTIALS')
  })

  it('supports keyboard login, pending state, /me restoration and logout', async () => {
    const api = createMockApi()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const login = vi.fn(async (input: Parameters<AccountApi['login']>[0]) => {
      await gate
      return api.login(input)
    })
    const getMe = vi.fn(api.getMe)
    const view = await open({ ...api, login, getMe })
    await screen.findByRole('heading', { name: '登录' })
    const keyboard = userEvent.setup()
    await keyboard.tab()
    expect(screen.getByLabelText('用户名', { exact: true })).toHaveFocus()
    await keyboard.type(screen.getByLabelText('用户名', { exact: true }), 'demo_user')
    await keyboard.tab()
    expect(screen.getByLabelText('密码', { exact: true })).toHaveFocus()
    await keyboard.type(screen.getByLabelText('密码', { exact: true }), password)
    await keyboard.tab()
    await keyboard.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: '登录中…' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('正在提交')
    release()
    await screen.findByRole('heading', { name: '管理台首页' })
    expect(login).toHaveBeenCalledTimes(1)
    expect(getMe).toHaveBeenCalledTimes(2)
    expect(screen.getByText('demo_user')).toBeInTheDocument()
    view.unmount()
    await open(api, '/login')
    await screen.findByRole('heading', { name: '管理台首页' })
    expect(window.location.pathname).toBe('/')
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }))
    await screen.findByRole('heading', { name: '登录' })
    expect(await api.getMe().catch((error: unknown) => error)).toMatchObject({ problem: { code: 'SESSION_REQUIRED' } })
    await expect(api.logout()).resolves.toBeUndefined()
  })

  it('recovers with a new one-time code and rejects reuse without disclosing account existence', async () => {
    const api = createMockApi()
    await open(api, '/recover')
    await screen.findByRole('heading', { name: '找回密码' })
    fill('unknown_user', newPassword, 'recover')
    fireEvent.click(screen.getByRole('button', { name: '找回密码' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('RECOVERY_INVALID')
    fill('demo_user', newPassword, 'recover', 'Z'.repeat(43))
    fireEvent.click(screen.getByRole('button', { name: '找回密码' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法恢复账号，请检查用户名和恢复码。')
    fill('demo_user', newPassword, 'recover')
    fireEvent.click(screen.getByRole('button', { name: '找回密码' }))
    await screen.findByRole('heading', { name: '密码已重设' })
    expect(screen.getByLabelText('新恢复码')).not.toHaveValue(demoCode)
    fireEvent.click(screen.getByRole('checkbox', { name: '我已保存恢复码' }))
    fireEvent.click(screen.getByRole('link', { name: '前往登录' }))
    fireEvent.click(screen.getByRole('link', { name: '找回密码' }))
    fill('demo_user', password, 'recover')
    fireEvent.click(screen.getByRole('button', { name: '找回密码' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('RECOVERY_INVALID')
    fireEvent.click(screen.getByRole('link', { name: '返回登录' }))
    fill('demo_user', newPassword)
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    await screen.findByRole('heading', { name: '管理台首页' })
  })
})
