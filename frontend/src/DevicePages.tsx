import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, validDeviceName } from './accountApi'
import type { AccountApi, Device, Pairing } from './accountApi'

function errorText(error: unknown) {
  if (!(error instanceof ApiError)) return '操作未完成，请检查连接后重试。'
  const { code, message, requestId } = error.problem
  return message + '（' + code + '；请求 ID：' + requestId + '）'
}
function isSessionError(error: unknown) {
  return error instanceof ApiError && error.problem.code === 'SESSION_REQUIRED'
}
function ErrorSummary({ message }: { message: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.focus() }, [message])
  return <div ref={ref} className="error" role="alert" tabIndex={-1}>{message}</div>
}
const platforms = { windows: 'Windows', macos: 'macOS', linux: 'Linux', other: '其他' }
function deviceStatus(device: Device) {
  return device.online ? '在线' : device.lastSeenAt ? '离线' : '从未连接'
}
function LastSeen({ device }: { device: Device }) {
  return device.lastSeenAt ? <time dateTime={device.lastSeenAt}>{device.lastSeenAt}</time> : <>尚无连接记录</>
}

type ListState = { items: Device[] | null; error: string; sessionLost: boolean }
export function DeviceList({ api, onSessionLost }: { api: AccountApi; onSessionLost: () => void }) {
  const [list, setList] = useState<ListState>({ items: null, error: '', sessionLost: false })
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [panel, setPanel] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [pairError, setPairError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [visible, setVisible] = useState(() => !document.hidden)
  const mounted = useRef(false)
  const refreshing = useRef(false)
  const baseline = useRef<Set<string>>(new Set())
  const activePairing = useRef<Pairing | null>(null)
  const pending = useRef(false)
  const pairGeneration = useRef(0)
  const restoreFocus = useRef(false)
  const startButton = useRef<HTMLButtonElement>(null)
  const panelHeading = useRef<HTMLHeadingElement>(null)

  const clearCode = useCallback(() => {
    activePairing.current = null
    setPairing(null)
    setRevealed(false)
  }, [])

  const refresh = useCallback(async () => {
    if (refreshing.current) return
    refreshing.current = true
    try {
      const { items } = await api.listDevices()
      if (!mounted.current) return
      setList({ items, error: '', sessionLost: false })
      if (activePairing.current && items.some((item) => !baseline.current.has(item.id))) {
        clearCode()
        setPanel(false)
        setNotice('配对成功，设备列表已更新。')
        restoreFocus.current = true
      }
    } catch (cause) {
      if (!mounted.current) return
      const sessionLost = isSessionError(cause)
      setList((previous) => ({ items: sessionLost ? null : previous.items, error: errorText(cause), sessionLost }))
      if (sessionLost) { clearCode(); setPanel(false) }
    } finally {
      refreshing.current = false
    }
  }, [api, clearCode])

  useEffect(() => {
    mounted.current = true
    void refresh()
    return () => {
      mounted.current = false
      pairGeneration.current += 1
      activePairing.current = null
    }
  }, [refresh])

  useEffect(() => {
    const change = () => { setVisible(!document.hidden); setNow(Date.now()) }
    const discard = () => { pairGeneration.current += 1; clearCode(); setPanel(false) }
    document.addEventListener('visibilitychange', change)
    window.addEventListener('pagehide', discard)
    return () => {
      document.removeEventListener('visibilitychange', change)
      window.removeEventListener('pagehide', discard)
    }
  }, [clearCode])

  useEffect(() => {
    if (panel && busy) panelHeading.current?.focus()
    else if (!busy && restoreFocus.current) {
      restoreFocus.current = false
      startButton.current?.focus()
    }
  }, [panel, busy])

  useEffect(() => {
    if (!pairing) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    const expiration = window.setTimeout(() => setNow(Date.now()), Math.max(0, Date.parse(pairing.expiresAt) - Date.now()))
    return () => { window.clearInterval(timer); window.clearTimeout(expiration) }
  }, [pairing])

  const remaining = pairing ? Math.max(0, Math.ceil((Date.parse(pairing.expiresAt) - now) / 1000)) : 0
  useEffect(() => {
    if (!pairing || remaining > 0) return
    clearCode()
    setPairError('PAIRING_INVALID：配对码已过期，请重新生成。')
  }, [pairing, remaining, clearCode])

  useEffect(() => {
    if (!pairing || !visible) return
    // Do not restart the interval on countdown ticks.
    const timer = window.setInterval(() => { if (!document.hidden && Date.parse(pairing.expiresAt) > Date.now()) void refresh() }, 3000)
    return () => window.clearInterval(timer)
  }, [pairing, visible, refresh])

  async function generate() {
    if (pending.current || !list.items) return
    pending.current = true
    setBusy(true)
    setPairError('')
    setNotice('')
    setPanel(true)
    clearCode()
    baseline.current = new Set(list.items.map((item) => item.id))
    const generation = ++pairGeneration.current
    try {
      const result = await api.createPairing()
      if (!mounted.current || generation !== pairGeneration.current) return
      activePairing.current = result
      setNow(Date.now())
      setPairing(result)
    } catch (cause) {
      if (!mounted.current || generation !== pairGeneration.current) return
      if (isSessionError(cause)) {
        setPanel(false)
        setList({ items: null, error: errorText(cause), sessionLost: true })
      } else setPairError(errorText(cause))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  async function cancel() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setPairError('')
    // Remove the secret immediately; cancellation may fail and must be retryable.
    clearCode()
    try {
      await api.cancelPairing()
      if (!mounted.current) return
      setPanel(false)
      setNotice('已取消配对。')
      restoreFocus.current = true
      void refresh()
    } catch (cause) {
      if (!mounted.current) return
      if (isSessionError(cause)) {
        setPanel(false)
        setList({ items: null, error: errorText(cause), sessionLost: true })
      } else setPairError(errorText(cause))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return <section aria-labelledby="device-list-heading" className="device-section">
    <div className="section-heading">
      <h2 id="device-list-heading">设备列表</h2>
      <div className="actions"><button type="button" disabled={!list.items} onClick={() => void refresh()}>刷新设备列表</button>
      <button ref={startButton} type="button" disabled={busy || panel || !list.items} onClick={generate}>添加设备</button></div>
    </div>
    {list.error && <ErrorSummary message={list.error} />}
    {list.sessionLost ? <button onClick={onSessionLost}>重新登录</button> :
      list.error ? <button onClick={() => void refresh()}>重试设备列表</button> : null}
    {!list.items && !list.error && <p role="status">正在加载设备…</p>}
    {list.items && <>
      <p className="muted">已配对 {list.items.length} / 100 台设备</p>
      {list.items.length === 0 ? <p>还没有设备。请添加设备并在本机客户端完成配对。</p> :
        <ul className="device-list">{list.items.map((device) => <li key={device.id}>
          <h3><Link to={'/devices/' + device.id}>{device.name}</Link></h3>
          <p>{platforms[device.platform]} · <strong>{deviceStatus(device)}</strong></p>
          <p className="muted">最后在线：<LastSeen device={device} /></p>
        </li>)}</ul>}
    </>}
    {notice && <p role="status">{notice}</p>}
    {panel && <section className="pairing-panel" aria-labelledby="pairing-heading">
      <h3 ref={panelHeading} id="pairing-heading" tabIndex={-1}>设备配对</h3>
      <p>在本机客户端输入配对码。重新生成会使旧码失效；配对期间设备列表每 3 秒更新。</p>
      <p className="muted">当前为 mock 环境，不会连接真实设备。关闭此面板会取消配对。</p>
      {pairError && <ErrorSummary message={pairError} />}
      {busy && <p role="status">正在处理配对请求…</p>}
      {pairing && remaining > 0 && <>
        <label htmlFor="pairing-code">配对码</label>
        <input id="pairing-code" type={revealed ? 'text' : 'password'} value={pairing.code} readOnly autoComplete="off" />
        <button type="button" aria-pressed={revealed} onClick={() => setRevealed(!revealed)}>{revealed ? '隐藏配对码' : '显示配对码'}</button>
        <p>剩余时间：<span role="timer" aria-live="off">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span></p>
        <p>有效至：<time dateTime={pairing.expiresAt}>{pairing.expiresAt}</time></p>
      </>}
      <div className="actions">
        <button type="button" disabled={busy || list.sessionLost} onClick={generate}>重新生成</button>
        <button type="button" disabled={busy || list.sessionLost} onClick={cancel}>取消配对</button>
      </div>
    </section>}
  </section>
}

function DeviceDetail({ api, id, onSessionLost }: { api: AccountApi; id: string; onSessionLost: () => void }) {
  const [device, setDevice] = useState<Device | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [sessionLost, setSessionLost] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const unpairButton = useRef<HTMLButtonElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    mounted.current = true
    let current = true
    api.getDevice(id).then((result) => {
      if (!current) return
      setDevice(result)
      setName(result.name)
    }).catch((cause: unknown) => {
      if (!current) return
      setDevice(null)
      setError(errorText(cause))
      setSessionLost(isSessionError(cause))
    })
    return () => { current = false; mounted.current = false }
  }, [api, id, attempt])

  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    const element = dialog.current
    if (confirm && element && !element.open) element.showModal()
    if (!confirm && element?.open) element.close()
  }, [confirm])

  function closeConfirm() {
    if (pending.current) return
    setConfirm(false)
    unpairButton.current?.focus()
  }

  async function mutate(action: 'rename' | 'unpair') {
    if (pending.current || !device) return
    setError('')
    setNotice('')
    if (action === 'rename' && !validDeviceName(name)) {
      setError('INVALID_INPUT：设备名称须为 1–64 个字符，不含首尾空白或控制字符。')
      return
    }
    pending.current = true
    setBusy(true)
    try {
      if (action === 'rename') {
        const updated = await api.renameDevice(id, name)
        if (mounted.current) {
          setDevice(updated)
          setName(updated.name)
          setNotice('设备名称已更新。')
        }
      } else {
        await api.unpairDevice(id)
        if (mounted.current) navigate('/', { replace: true })
      }
    } catch (cause) {
      if (!mounted.current) return
      setError(errorText(cause))
      setConfirm(false)
      if (isSessionError(cause) || (cause instanceof ApiError && cause.problem.code === 'NOT_FOUND')) {
        setDevice(null)
        setSessionLost(isSessionError(cause))
      }
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return <section className="device-section">
    <Link to="/">返回设备列表</Link>
    <h2 ref={heading} tabIndex={-1}>设备详情</h2>
    {error && <ErrorSummary message={error} />}
    {sessionLost && <button onClick={onSessionLost}>重新登录</button>}
    {!device && !error && <p role="status">正在加载设备详情…</p>}
    {!device && error && !sessionLost && <button onClick={() => { setError(''); setAttempt((value) => value + 1) }}>重试设备详情</button>}
    {device && <>
      <dl>
        <dt>设备名称</dt><dd>{device.name}</dd>
        <dt>设备 ID</dt><dd>{device.id}</dd>
        <dt>平台</dt><dd>{platforms[device.platform]}</dd>
        <dt>连接状态</dt><dd>{deviceStatus(device)}</dd>
        <dt>最后在线</dt><dd><LastSeen device={device} /></dd>
        <dt>文件共享</dt><dd>{device.fileSharing ? '已启用' : '未启用'}</dd>
      </dl>
      <form noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void mutate('rename') }} aria-busy={busy}>
        <label htmlFor="device-name">新设备名称</label>
        <input id="device-name" value={name} onChange={(event) => setName(event.target.value)} disabled={busy} aria-describedby="device-name-help" required />
        <p id="device-name-help" className="hint">1–64 个字符，不含首尾空白或控制字符。</p>
        <button type="submit" disabled={busy}>保存名称</button>
      </form>
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">正在提交设备操作…</p>}
      <button ref={unpairButton} className="danger-button" type="button" disabled={busy} onClick={() => setConfirm(true)}>解绑设备</button>
      <dialog ref={dialog} aria-labelledby="unpair-heading" onCancel={(event) => { event.preventDefault(); closeConfirm() }}>
        <h3 id="unpair-heading">确认解绑设备</h3>
        <p>解绑「{device.name}」将立即断开连接，并移除该设备的全部授权。此操作不可撤销。</p>
        <div className="actions">
          <button type="button" autoFocus disabled={busy} onClick={closeConfirm}>取消</button>
          <button type="button" className="danger-button" disabled={busy} onClick={() => void mutate('unpair')}>确认解绑</button>
        </div>
      </dialog>
    </>}
  </section>
}

export function DeviceDetailRoute(props: { api: AccountApi; onSessionLost: () => void }) {
  const { id = '' } = useParams()
  return <DeviceDetail key={id} id={id} {...props} />
}
