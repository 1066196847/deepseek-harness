// Headless (ELECTRON_RUN_AS_NODE) child that runs the UI-TARS agent outside the Host.
//
// libnut initializes AppKit in whatever process loads it, and AppKit defaults a
// bundle-launched process to the regular activation policy, which puts a second
// icon in the Dock. Screen capture only works while the process keeps the TCC
// responsibility of the launch chain, so this child stays headless like the
// Host and instead drops itself to the accessory policy (no Dock icon, no menu
// bar) through one ObjC call before libnut touches AppKit.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setAccessoryActivationPolicy } from './macos-accessory.mjs'
import { accessibilityTrusted, requestScreenCapture, screenCaptureStatus } from './macos-permissions.mjs'

const emit = (payload) => {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

const fail = (message) => {
  emit({ type: 'failed', message })
  process.exit(1)
}

try {
  setAccessoryActivationPolicy()
} catch (error) {
  // Degrade to a visible Dock icon rather than failing the task.
  process.stderr.write(`[agent-runner] accessory policy unavailable: ${String(error)}\n`)
}

// libnut dereferences a bad bitmap pointer when the capture grant is missing,
// so refuse before it loads instead of dying with SIGBUS mid-task.
if (screenCaptureStatus() !== 'authorized') {
  requestScreenCapture()
  fail('缺少屏幕录制授权：系统可能已弹出提示，请到「系统设置 → 隐私与安全性 → 屏幕录制」勾选本应用后重试')
}
if (!accessibilityTrusted()) {
  fail('缺少辅助功能授权：请到「系统设置 → 隐私与安全性 → 辅助功能」勾选本应用后重试')
}

const abort = new AbortController()
process.on('SIGTERM', () => abort.abort())

let request = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { request += chunk })
process.stdin.on('end', () => { void run() })

async function run() {
  let cfg
  try {
    cfg = JSON.parse(request)
  } catch {
    fail('runner: 请求不是合法 JSON')
    return
  }
  const start = Date.now()
  let status = 'init'
  let lastReply = ''
  let error = ''
  // GUIAgent/Model/Operator 的运行日志落盘，供 tail -f 观察；stdout 只走 NDJSON 协议。
  // 每轮任务启动时覆盖上一轮日志，文件只保留最近一次运行。
  const logFile = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'logs', 'gui-agent.log')
  const formatArg = (a) => {
    if (typeof a === 'string') return a
    if (a instanceof Error) return a.stack || a.message
    try { return JSON.stringify(a) } catch { return String(a) }
  }
  // 日志时间戳用机器本地时间（不带时区标记），便于与本地钟表对照。
  const localStamp = (d = new Date()) => {
    const pad = (n, w = 2) => String(n).padStart(w, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
      `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
  }
  const writeLog = (level, args, overwrite = false) => {
    let line = args.map(formatArg).join(' ')
    // SDK 会把含 apiKey 的 model config 整体打进日志，落盘前抹掉。
    if (typeof cfg.apiKey === 'string' && cfg.apiKey !== '') line = line.split(cfg.apiKey).join('***')
    try {
      const write = overwrite ? writeFileSync : appendFileSync
      write(logFile, `${localStamp()} [${level}] ${line}\n`)
    } catch (logError) {
      // 日志写失败（磁盘/权限）不应中断桌面任务。
      process.stderr.write(`[agent-runner] log write failed: ${String(logError)}\n`)
    }
  }
  const logger = {
    info: (...args) => writeLog('INFO', args),
    warn: (...args) => writeLog('WARN', args),
    error: (...args) => writeLog('ERROR', args),
    debug: (...args) => writeLog('DEBUG', args),
  }
  try {
    mkdirSync(join(logFile, '..'), { recursive: true })
    writeLog('INFO', [`=== run start pid=${process.pid} goal=${cfg.goal} ===`], true)
    const { GUIAgent, StatusEnum, SeedModel } = await import('@deepseek-ai/ui-tars-sdk')
    const { NutJSOperator } = await import('@deepseek-ai/ui-tars-operator-nut-js')
    // libnut 的预编译截屏在外接显示器改变主屏 bounds/缩放时会越界写位图缓冲（SIGBUS）；
    // 改用 CoreGraphics 只截主显示器，鼠标键盘仍走 libnut。
    if (process.platform === 'darwin') {
      const { providerRegistry } = await import('@computer-use/nut-js')
      const { createCoreGraphicsScreenProvider } = await import('./macos-screen-capture.mjs')
      providerRegistry.registerScreenProvider(createCoreGraphicsScreenProvider(providerRegistry.getScreen()))
    }
    // Doubao-Seed 系列走方舟官方 Seed GUI 协议（<seed:tool_call> + 0–1000 相对坐标），
    // 其余模型走 UI-TARS 的 Thought/Action 协议。
    const modelConfig = { baseURL: cfg.baseURL, apiKey: cfg.apiKey, model: cfg.model }
    // 预热到模型端点的 TLS 连接：否则首请求额外承担握手+冷启动耗时（实测 14.5s）。
    try { await fetch(cfg.baseURL, { method: 'HEAD' }) } catch (error) { writeLog('WARN', ['model endpoint prewarm failed', error]) }
    const agent = new GUIAgent({
      model: cfg.model.startsWith('doubao-seed') ? new SeedModel(modelConfig) : modelConfig,
      operator: new NutJSOperator(),
      logger,
      signal: abort.signal,
      maxLoopCount: cfg.maxLoopCount,
      // 只发最近 2 张截图：历史截图的 vision tokens 随轮数线性累积，是 invoke 耗时的主因。
      maxImageLength: 2,
      onData: ({ data }) => {
        status = data.status
        for (const msg of data.conversations ?? []) {
          if (msg.from === 'gpt' && typeof msg.value === 'string') lastReply = msg.value
        }
        emit({ type: 'status', status, elapsedMs: Date.now() - start })
      },
      onError: ({ error: err }) => {
        error = String(err instanceof Error ? err.message : JSON.stringify(err))
      },
    })
    await agent.run(cfg.goal)
    if (abort.signal.aborted) { fail('桌面任务已取消'); return }
    if (error !== '') { fail(error); return }
    // run() 正常返回不代表成功：end 是唯一成功终态，call_user 表示还需要用户补充信息。
    if (status !== StatusEnum.END && status !== StatusEnum.CALL_USER) {
      fail(`桌面任务未正常结束，最后状态：${status}`)
      return
    }
    emit({
      type: 'done',
      status,
      elapsedMs: Date.now() - start,
      agentReport: lastReply || '没有收到文字结果',
    })
    process.exit(0)
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err))
  }
}
