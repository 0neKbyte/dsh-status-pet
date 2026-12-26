// 回归测试：侧栏按钮依赖的 /status-pet/api/* 路由必须在 webServer 服务“晚到”时也能注册上。
// 2026-12-20 的故障：冷启动时同步 ctx.get('webServer') 拿到 undefined → 直接 return，路由永久缺失，
// 浏览器拿到 404，点击“启动桌宠”没有任何反应。
import test from 'node:test'
import assert from 'node:assert/strict'
import { Runtime } from '../lib/runtime.js'

function makeHarness({ inject = true, getNow = null } = {}) {
  const routes = new Map()
  const removals = []
  const webServer = {
    register(spec) {
      routes.set(spec.path, spec)
      return () => removals.push(spec.path)
    },
  }
  let pending = null
  const ctx = {}
  if (getNow) ctx.get = (name) => (name === 'webServer' ? getNow() : undefined)
  if (inject) ctx.inject = (deps, cb) => { pending = { deps, cb } }
  const runtime = Object.create(Runtime.prototype)
  Object.assign(runtime, {
    ctx, disposed: false, warned: new Set(), warnOnce(key, err) { this.warned.add(key) },
    disposers: [], webRoutes: false, version: '0.2.0',
    userQuit: true, overlayPid: 0,
    lastCommand: null,
    overlayRunning() { return false },
    startOverlayForUser(type) { this.lastCommand = type; this.userQuit = false; return true },
  })
  // Runtime.prototype.config 只有 getter（读 configStore.value），实例上要用 defineProperty 覆盖。
  Object.defineProperty(runtime, 'config', { value: { ui: { hidden: false } }, configurable: true, writable: true })
  return {
    runtime, routes, webServer, removals,
    pending: () => pending,
    fire: (injectedCtx) => { const p = pending; pending = null; p.cb(injectedCtx || { webServer, get: (n) => (n === 'webServer' ? webServer : undefined) }) },
  }
}

function fakeRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    end(chunk) { if (chunk) this.body += String(chunk) },
  }
}

test('冷启动：webServer 尚未就绪时先等待，服务就绪后再注册三条同源路由', async () => {
  const h = makeHarness({ inject: true, getNow: () => undefined })
  h.runtime.registerWebApi()
  // 关键：apply 阶段拿不到服务不能就此放弃，也不能把“已注册”标成 true。
  assert.equal(h.runtime.webRoutes, false)
  assert.equal(h.routes.size, 0)
  assert.ok(h.pending(), '应当通过 ctx.inject 等待 webServer')
  assert.deepEqual(h.pending().deps, ['webServer'])
  assert.equal(h.runtime.warned.has('web-routes'), false)

  h.fire()
  assert.equal(h.runtime.webRoutes, true)
  assert.deepEqual([...h.routes.keys()].sort(), [
    '/status-pet/api/open-settings', '/status-pet/api/start', '/status-pet/api/status',
  ])
  for (const spec of h.routes.values()) assert.equal(spec.kind, 'exact')
  assert.equal(h.runtime.disposers.length, 3)

  // GET /status → ok + running 状态，供侧栏按钮轮询。
  let res = fakeRes()
  await h.routes.get('/status-pet/api/status').handler({ method: 'GET', headers: {} }, res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(JSON.parse(res.body), { ok: true, running: false, hidden: false, userQuit: true, version: '0.2.0' })

  // POST /start → 走同一条 startOverlayForUser('show')，并复位 userQuit。
  res = fakeRes()
  await h.routes.get('/status-pet/api/start').handler({ method: 'POST', headers: {} }, res)
  assert.equal(res.statusCode, 200)
  assert.equal(JSON.parse(res.body).ok, true)
  assert.equal(h.runtime.lastCommand, 'show')
  assert.equal(h.runtime.userQuit, false)

  // POST /open-settings → 运行中再点按钮时发送设置命令。
  res = fakeRes()
  await h.routes.get('/status-pet/api/open-settings').handler({ method: 'POST', headers: {} }, res)
  assert.equal(h.runtime.lastCommand, 'open-settings')

  // 方法不匹配 → 405；跨站 → 403。
  res = fakeRes()
  await h.routes.get('/status-pet/api/status').handler({ method: 'POST', headers: {} }, res)
  assert.equal(res.statusCode, 405)
  res = fakeRes()
  await h.routes.get('/status-pet/api/start').handler({ method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }, res)
  assert.equal(res.statusCode, 403)
})

test('兼容：没有 ctx.inject 时同步注册；服务已就绪时也不丢路由', () => {
  const h = makeHarness({ inject: false, getNow: () => h.webServer })
  h.runtime.registerWebApi()
  assert.equal(h.runtime.webRoutes, true)
  assert.equal(h.routes.size, 3)
})

test('已卸载的 Runtime 即使在之后收到注入回调也不再注册路由', () => {
  const h = makeHarness({ inject: true, getNow: () => undefined })
  h.runtime.registerWebApi()
  h.runtime.disposed = true
  h.fire()
  assert.equal(h.routes.size, 0)
  assert.equal(h.runtime.webRoutes, false)
})
