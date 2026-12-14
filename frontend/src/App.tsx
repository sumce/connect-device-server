import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { ApiError, mockApi, validPassword, validRecoveryCode, validUsername } from './accountApi'
import type { AccountApi, Config, User } from './accountApi'
import { DeviceList, DeviceDetailRoute } from './DevicePages'

type Mode = 'login' | 'register' | 'recover'
type Startup = { config: Config; user: User | null }

function errorText(error: unknown, mode?: Mode) {
  if (!(error instanceof ApiError)) return '操作未完成，请检查连接后重试。'
  const { code, message, requestId } = error.problem
  const safeMessage = mode === 'login' && code === 'INVALID_CREDENTIALS'
    ? '用户名或密码有误。'
    : mode === 'recover' && code === 'RECOVERY_INVALID'
      ? '无法恢复账号，请检查用户名和恢复码。'
      : message
  return safeMessage + '（' + code + '；请求 ID：' + requestId + '）'
}

function ErrorSummary({ message }: { message: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.focus() }, [message])
  return <div className="error" role="alert" tabIndex={-1} ref={ref}>{message}</div>
}

function Heading({ children }: { children: string }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  return <h1 ref={ref} tabIndex={-1}>{children}</h1>
}

function RecoveryReceipt({ code, mode }: { code: string; mode: Mode }) {
  const [visible, setVisible] = useState(false)
  const [saved, setSaved] = useState(false)
  const [copyMessage, setCopyMessage] = useState('')
  // Do not put a recovery code in URLs, history state, or browser storage.
  return (
    <section className="account-card">
      <Heading>{mode === 'register' ? '注册成功' : '密码已重设'}</Heading>
      <p>请妥善保存新的恢复码。它只在此处展示一次，离开或刷新页面后无法再次查看。</p>
      <label htmlFor="issued-code">新恢复码</label>
      <input id="issued-code" type={visible ? 'text' : 'password'} value={code} readOnly autoComplete="off" />
      <div className="actions">
        <button type="button" onClick={() => setVisible(!visible)} aria-pressed={visible}>{visible ? '隐藏恢复码' : '显示恢复码'}</button>
        <button type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(code)
            setCopyMessage('已复制恢复码。')
          } catch {
            setCopyMessage('无法自动复制，请显示恢复码后手动复制。')
          }
        }}>复制恢复码</button>
      </div>
      <p role="status">{copyMessage}</p>
      <label className="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />我已保存恢复码</label>
      {saved ? <Link className="primary link-button" to="/login" replace>前往登录</Link> : <button className="primary" disabled>前往登录</button>}
    </section>
  )
}

function AccountForm({ mode, config, api, onLogin }: {
  mode: Mode; config: Config; api: AccountApi; onLogin: (user: User) => void
}) {
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState('')
  useEffect(() => {
    mounted.current = true
    // Discard a displayed receipt if the browser puts this page in its back/forward cache.
    const discard = () => setReceipt('')
    window.addEventListener('pagehide', discard)
    return () => {
      mounted.current = false
      window.removeEventListener('pagehide', discard)
    }
  }, [])

  const title = mode === 'login' ? '登录' : mode === 'register' ? '注册' : '找回密码'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const username = String(fields.get('username') ?? '')
    const password = String(fields.get('password') ?? '')
    const recoveryCode = String(fields.get('recoveryCode') ?? '')
    setError('')
    if (!validUsername(username) || !validPassword(password) || (mode === 'recover' && !validRecoveryCode(recoveryCode))) {
      setError(mode === 'login' ? '用户名或密码有误。' : mode === 'recover'
        ? '无法恢复账号，请检查用户名、恢复码和新密码。'
        : 'INVALID_INPUT：请检查用户名和密码格式。')
      return
    }
    pending.current = true
    setBusy(true)
    try {
      if (mode === 'login') {
        await api.login({ username, password })
        const user = await api.getMe()
        form.reset()
        onLogin(user)
      } else {
        const result = mode === 'register'
          ? await api.register({ username, password })
          : await api.recover({ username, recoveryCode, newPassword: password })
        form.reset()
        if (mounted.current) setReceipt(result.recoveryCode)
      }
    } catch (cause) {
      if (mounted.current) setError(errorText(cause, mode))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  if (receipt) return <RecoveryReceipt code={receipt} mode={mode} />
  if (mode === 'register' && !config.registrationOpen) {
    return <section className="account-card"><Heading>注册</Heading>
      <ErrorSummary message="REGISTRATION_CLOSED：注册已关闭。" />
      <Link to="/login" replace>返回登录</Link>
    </section>
  }
  return (
    <section className="account-card">
      <Heading>{title}</Heading>
      <p className="muted">当前为前端模拟环境，请勿输入真实账号或密码。</p>
      {error && <ErrorSummary message={error} />}
      <form onSubmit={submit} noValidate aria-busy={busy}>
        <fieldset disabled={busy}>
          <label htmlFor="username">用户名</label>
          <input id="username" name="username" autoComplete="username" required aria-describedby="username-help" />
          <p className="hint" id="username-help">3–32 个英文字母、数字、下划线、点或连字符；首字符不能是点或连字符。</p>
          {mode === 'recover' && <>
            <label htmlFor="recoveryCode">恢复码</label>
            <input id="recoveryCode" name="recoveryCode" type="password" autoComplete="off" required aria-describedby="code-help" />
            <p className="hint" id="code-help">43 个字符的一次性恢复码。</p>
          </>}
          <label htmlFor="password">{mode === 'recover' ? '新密码' : '密码'}</label>
          <input id="password" name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required aria-describedby="password-help" />
          <p className="hint" id="password-help">15–128 个 Unicode 字符，保留前后空格。</p>
          <button className="primary" type="submit" disabled={busy}>{busy ? title + '中…' : title}</button>
        </fieldset>
        <p role="status">{busy ? '正在提交，请稍候。' : ''}</p>
      </form>
      <nav aria-label="账号流程" className="actions">
        {mode !== 'login' && <Link to="/login">返回登录</Link>}
        {mode === 'login' && config.registrationOpen && <Link to="/register">注册账号</Link>}
        {mode === 'login' && <Link to="/recover">找回密码</Link>}
      </nav>
    </section>
  )
}

function Dashboard({ user, api, onLogout }: { user: User; api: AccountApi; onLogout: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function logout() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await api.logout()
      onLogout()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return <>
    <header className="topbar">
      <strong>Connect Device</strong>
      <nav aria-label="管理台导航"><Link to="/">首页</Link></nav>
      <button type="button" disabled={busy} onClick={logout}>{busy ? '退出中…' : '退出登录'}</button>
    </header>
    <section className="dashboard">
      <Heading>管理台首页</Heading>
      {error && <ErrorSummary message={error} />}
      <p role="status">{busy ? '正在退出登录。' : ''}</p>
      <h2>当前账号</h2>
      <dl><dt>用户名</dt><dd>{user.username}</dd><dt>账号 ID</dt><dd>{user.id}</dd><dt>创建时间</dt><dd><time dateTime={user.createdAt}>{user.createdAt}</time></dd></dl>
      <Routes>
        <Route index element={<DeviceList api={api} onSessionLost={onLogout} />} />
        <Route path="devices/:id" element={<DeviceDetailRoute api={api} onSessionLost={onLogout} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </section>
  </>
}

function AccountRoutes({ api }: { api: AccountApi }) {
  const [startup, setStartup] = useState<Startup | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    Promise.all([
      api.getConfig(),
      api.getMe().catch((cause: unknown) => {
        if (cause instanceof ApiError && cause.problem.code === 'SESSION_REQUIRED') return null
        throw cause
      }),
    ]).then(([config, user]) => {
      if (active) setStartup({ config, user })
    }).catch((cause: unknown) => {
      if (active) setError(errorText(cause))
    })
    return () => { active = false }
  }, [api, attempt])

  if (!startup) return <main className="app-shell">
    <Heading>Connect Device</Heading>
    {error ? <><ErrorSummary message={error} /><button onClick={() => { setError(''); setAttempt((n) => n + 1) }}>重试</button></> : <p role="status">正在读取配置和登录状态…</p>}
  </main>

  const { config, user } = startup
  const setUser = (next: User | null) => setStartup({ config, user: next })
  const accountPage = (mode: Mode) => user ? <Navigate to="/" replace /> :
    <AccountForm key={mode} mode={mode} config={config} api={api} onLogin={setUser} />

  return <main className="app-shell">
    <Routes>
      <Route path="/*" element={user ? <Dashboard user={user} api={api} onLogout={() => setUser(null)} /> : <Navigate to="/login" replace />} />
      <Route path="/login" element={accountPage('login')} />
      <Route path="/register" element={accountPage('register')} />
      <Route path="/recover" element={accountPage('recover')} />
    </Routes>
  </main>
}

export default function App({ api = mockApi }: { api?: AccountApi }) {
  return <BrowserRouter><AccountRoutes api={api} /></BrowserRouter>
}
