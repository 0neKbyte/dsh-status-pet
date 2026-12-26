// 桌宠的宿主半部：观察 DSH 事件 → 维护状态 → 本地 HTTP 状态源 → 拉起/守护置顶桌宠进程。
// 零额外模型调用是默认路径；只有用户打开 AI 摘要 / LLM 估算时才会调用 summarizeWithLlm。
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { ConfigStore } from './config.js?rev=14'
import { StatsStore } from './stats.js'
import { Tracker, ACTIVE, WAITING } from './tracker.js?rev=7'
import { toolLabel, cleanLine, extractText, summarizeArgs } from './describe.js'
import { computeLocalEta, formatEta, formatClock, formatDuration } from './estimate.js'
import { summarizeWithLlm, summarizeConversation } from './summary.js?rev=8'
import { renderTemplate } from './defaults.js'

const FINISHED = new Set(['done', 'error', 'stopped'])
const RETAIN_MS = 20 * 60 * 1000

function readJsonBody(req) {
  return new Promise((resolve) => {
    // 先收集原始 Buffer 再整体按 UTF-8 解码：逐块拼字符串可能在多字节汉字中间切断，或受请求编码影响。
    const chunks = []
    let size = 0
    req.on('data', (c) => { if (size < 32768) { chunks.push(c); size += c.length } })
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch { resolve({}) } })
    req.on('error', () => resolve({}))
  })
}

export class Runtime {
  constructor(ctx, { packageRoot, dshHome, version }) {
    this.ctx = ctx
    this.packageRoot = packageRoot
    this.dshHome = dshHome
    this.version = version
    this.dir = path.join(dshHome, 'status-pet')
    this.runtimeFile = path.join(this.dir, 'runtime.json')
    this.configStore = new ConfigStore(this.dir)
    this.stats = new StatsStore(this.dir)
    this.notifications = []
    this.notifSeq = 0
    this.spotlightId = null
    this.rotation = { sig: '', nextDueAt: 0, pointer: 0 }
    this.fixed = { key: '', nextDueAt: 0 }
    this.aiInflight = new Set()
    this.summaryInflight = new Set()
    this.lastSummary = null
    this.overlayCommand = null
    this.timers = new Set()
    this.disposers = []
    this.tickTimer = null
    this.tickCount = 0
    this.server = null
    this.port = 0
    this.token = crypto.randomBytes(18).toString('hex')
    this.overlayPid = 0
    this.userQuit = false
    this.spawning = false
    this.webRoutes = false
    this.disposed = false
    this.pendingCounter = 0
    this.warned = new Set()
    this.tracker = new Tracker({
      ctx,
      stats: this.stats,
      hooks: {
        onUserTurn: (s) => { this.onUserTurn(s) },
        onFinished: (s, kind) => { this.onFinished(s, kind) },
        onError: (where, err) => this.warnOnce(where, err),
      },
    })
  }

  get config() { return this.configStore.value }

  warnOnce(key, detail) {
    if (this.warned.has(key)) return
    this.warned.add(key)
    try { console.warn(`[status-pet] ${key}: ${String(detail?.message || detail || '')}`) } catch {}
  }

  start() {
    this.tracker.hydrate()
    this.attachListeners()
    this.startServer()
    this.registerWebApi()
    this.tickTimer = setInterval(() => { try { this.tick() } catch (err) { this.warnOnce('tick', err) } }, 1000)
    this.tick()
  }

  stop() {
    if (this.disposed) return
    this.disposed = true
    if (this.tickTimer) clearInterval(this.tickTimer)
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    for (const dispose of this.disposers) { try { dispose?.() } catch {} }
    this.disposers = []
    try { this.server?.close() } catch {}
    try {
      const cur = JSON.parse(fs.readFileSync(this.runtimeFile, 'utf8'))
      if (cur?.token === this.token) fs.unlinkSync(this.runtimeFile)
    } catch {}
  }

  listen(name, handler, prepend = false) {
    try {
      const dispose = prepend ? this.ctx.on(name, handler, true) : this.ctx.on(name, handler)
      if (typeof dispose === 'function') this.disposers.push(dispose)
    } catch (err) {
      this.warnOnce('listen:' + name, err)
    }
  }

  attachListeners() {
    this.listen('session/event', (session, event) => this.tracker.onSessionEvent(session, event))
    this.listen('agent/assistant-stream', (payload) => this.tracker.onStream(payload))
    this.listen('agent/status', (payload) => this.tracker.onAgentStatus(payload))
    this.listen('agent/error', (payload) => this.tracker.onAgentError(payload))
    this.listen('api-session/status', (sessionId, running) => this.tracker.onApiStatus(sessionId, running))
    this.listen('approval/request', (req, next) => this.handleApproval(req, next), true)
    this.listen('user-questions/request', (request, next) => this.handleQuestion(request, next), true)
  }

  onUserTurn(s) {
    if (s) this.spotlightId = s.id
  }

  onFinished(s, kind) {
    if (!s) return
    this.spotlightId = s.id
    const now = Date.now()
    if (kind === 'done') {
      this.emitNotification('done', s, { title: s.title || '对话', duration: formatDuration(s.turnDurationMs) })
    } else if (kind === 'error') {
      this.emitNotification('error', s, { title: s.title || '对话', error: cleanLine(s.lastErrorText || '未知错误', 60) })
    }
    void now
  }

  async handleApproval(req, next) {
    if (this.disposed) return next()
    const id = req?.agent?.id
    if (!id) return next()
    const s = this.tracker.getOrCreate(id)
    if (!s) return next()
    const key = req.callId ? String(req.callId) : 'a' + (++this.pendingCounter)
    const disp = req.displayReason
    const reason = cleanLine((disp && (disp.zh || disp['zh-CN'] || disp['zh-Hans'] || disp.en)) || req.reason || '', 60)
    const entry = { key, toolName: String(req.toolName || 'tool'), reason, since: Date.now() }
    this.tracker.addApproval(id, entry)
    // 自动审批会在几毫秒内返回；稍等片刻再提醒，避免为“瞬间通过”的请求误报“等你审批”。
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      if (this.disposed) return
      const cur = this.tracker.sessions.get(s.id)
      if (cur && cur.pendingApprovals.has(key) && cur.state === 'waiting_approval') {
        this.spotlightId = s.id
        this.emitNotification('approval', cur, {
          title: cur.title || '对话', tool: toolLabel(entry.toolName), toolRaw: entry.toolName,
          reason: entry.reason ? `原因：${entry.reason}。` : '',
        })
      }
    }, 350)
    this.timers.add(timer)
    try {
      return await next()
    } catch (err) {
      this.warnOnce('approval', err)
      return 'unavailable'
    } finally {
      clearTimeout(timer)
      this.timers.delete(timer)
      this.tracker.removeApproval(id, key)
    }
  }

  async handleQuestion(request, next) {
    if (this.disposed) return next()
    try {
      const text = (Array.isArray(request?.questions) ? request.questions : []).map((q) => q?.question).filter(Boolean).join(' / ')
      let s = null
      const id = request?.agent?.id
      if (id) s = this.tracker.getOrCreate(id)
      if (!s) s = this.tracker.latestQuestionCandidate()
      if (s) {
        const key = request?.wait?.callId ? String(request.wait.callId) : 'q' + (++this.pendingCounter)
        const entry = { key, text: cleanLine(text, 100), since: Date.now() }
        this.tracker.addQuestion(s.id, entry)
        this.spotlightId = s.id
        this.emitNotification('question', s, { title: s.title || '对话', question: cleanLine(text, 72) || '有个小问题想问你' })
        try {
          return await next()
        } finally {
          this.tracker.removeQuestion(s.id, key)
        }
      }
    } catch (err) {
      this.warnOnce('question', err)
    }
    return next()
  }

  emitNotification(kind, s, vars) {
    const cfg = this.config
    const wantBubble = cfg.bubble.events[kind] !== false
    const wantSound = cfg.sound.enabled && cfg.sound.events[kind] !== false
    const text = wantBubble || wantSound ? renderTemplate(cfg.texts[kind] ?? '', vars || {}).trim() : ''
    if (!wantSound && (!wantBubble || !text)) return null
    const bubble = wantBubble && !!text
    if (!bubble && !wantSound) return null
    const n = {
      seq: ++this.notifSeq, kind, sessionId: s?.id || '', title: s?.title || '',
      text: bubble ? text : '', bubble, sound: wantSound ? kind : null,
      persistent: kind === 'approval' || kind === 'question', createdAt: Date.now(),
    }
    this.notifications.push(n)
    if (this.notifications.length > 40) this.notifications.splice(0, this.notifications.length - 40)
    return n
  }

  /** 用户从桌宠面板按需点选的摘要：直接推一条自定义气泡通知（不走事件台词模板）。 */
  pushRaw(kind, s, text, { sound = null, persistent = false } = {}) {
    const n = {
      seq: ++this.notifSeq, kind, sessionId: s?.id || '', title: s?.title || '',
      text: String(text || ''), bubble: !!text, sound, persistent, createdAt: Date.now(),
    }
    this.notifications.push(n)
    if (this.notifications.length > 40) this.notifications.splice(0, this.notifications.length - 40)
    return n
  }

  /**
   * 为“按需总结某条对话”收集这条会话最近的片段：最近的用户请求、最近的助手回复、最近用过的工具。
   * 只在用户点选时读一次事件流，比定时摘要的几行状态更完整，但仍然只截取片段、不会把整份历史发出去。
   */
  buildConversationDigest(s, now) {
    const sess = this.tracker.lookup(s.id)
    const userTexts = [], assistantTexts = [], toolCalls = []
    let firstUser = ''
    try {
      const events = sess && typeof sess.snapshotEvents === 'function' ? sess.snapshotEvents() : []
      for (const ev of events) {
        if (!ev || !ev.type) continue
        if (ev.type === 'user/message') {
          const txt = extractText(ev.data?.content ?? ev.data?.message?.content).trim()
          if (txt && !/^<\s*system-reminder/i.test(txt)) { if (!firstUser) firstUser = txt; userTexts.push(txt); if (userTexts.length > 4) userTexts.shift() }
        } else if (ev.type === 'assistant/message') {
          const txt = extractText(ev.data?.message?.content).trim()
          if (txt) { assistantTexts.push(txt); if (assistantTexts.length > 3) assistantTexts.shift() }
        } else if (ev.type === 'tool/call') {
          const name = String(ev.data?.name || '')
          const detail = summarizeArgs(ev.data?.arguments, name)
          toolCalls.push({ name, detail })
          if (toolCalls.length > 10) toolCalls.shift()
        }
      }
    } catch {}
    // 兜底：事件流拿不到时用 Tracker 已经累积的摘要
    if (!userTexts.length && s.firstUserText) userTexts.push(s.firstUserText)
    if (!assistantTexts.length && s.lastAssistantText) assistantTexts.push(s.lastAssistantText)
    const view = this.viewSession(s, now)
    const lines = []
    lines.push('【会话标题】' + (s.title || '未命名对话'))
    if (s.cwd) lines.push('【工作目录】' + s.cwd)
    lines.push('【当前状态】' + view.activity + (view.timeText ? '，' + view.timeText : '') + (view.etaText ? '，' + view.etaText : ''))
    if (s.state === 'waiting_approval' && view.pendingApproval) lines.push('【正在等用户】审批工具：' + view.pendingApproval.toolLabel + (view.pendingApproval.reason ? '（' + view.pendingApproval.reason + '）' : ''))
    else if (s.state === 'waiting_question' && view.pendingQuestion) lines.push('【正在等用户】回答问题：' + cleanLine(view.pendingQuestion.text, 120))
    else if (s.state === 'done') lines.push('【最近结果】这一轮已完成，用时 ' + (formatDuration(s.turnDurationMs || 0)) + '。')
    else if (s.state === 'error') lines.push('【最近结果】这一轮出错：' + cleanLine(s.lastErrorText || '未知错误', 100))
    if (firstUser) lines.push('【用户最早的请求（截断）】' + cleanLine(firstUser, 360))
    if (userTexts.length) {
      lines.push('【最近的用户消息（从旧到新）】')
      for (const t of userTexts) lines.push('- ' + cleanLine(t, 260))
    }
    if (assistantTexts.length) {
      lines.push('【最近的助手回复（从旧到新，截断）】')
      for (const t of assistantTexts) lines.push('- ' + cleanLine(t.replace(/\s+/g, ' '), 420))
    }
    const recentTools = toolCalls.length ? toolCalls : (s.recentTools || []).slice(-8).map((t) => ({ name: t.name, detail: summarizeArgs(t.args, t.name) }))
    if (recentTools.length) {
      lines.push('【最近用过的工具（从旧到新）】')
      for (const t of recentTools) lines.push('- ' + t.name + (t.detail ? '：' + t.detail : ''))
    }
    return lines.join('\n')
  }

  runConversationSummary(id) {
    id = String(id || '')
    let s = this.tracker.sessions.get(id)
    if (!s) {
      const sess = this.tracker.lookup(id)
      if (sess) s = this.tracker.getOrCreate(id, sess)
    }
    if (!s) { this.pushRaw('summary', null, '找不到这条对话了，可能它已经被关闭或归档。'); return }
    if (this.summaryInflight.has(id)) return
    this.summaryInflight.add(id)
    const cfg = this.config
    const now = Date.now()
    const title = s.title || '这条对话'
    const digest = this.buildConversationDigest(s, now)
    summarizeConversation({ ctx: this.ctx, cfg, session: s, digest })
      .then((res) => {
        if (this.disposed) return
        if (res?.usage) { try { this.stats.addAiUsage(res.usage) } catch {} }
        const sound = cfg.sound.enabled && cfg.sound.events.progress ? 'progress' : null
        if (res?.ok) {
          let text = `「${title}」\n${res.text}`
          if (res.usage) text += `\n\n— 本次额外用量：输入 ${Math.max(0, Number(res.usage.inputTokens) || 0)} · 输出 ${Math.max(0, Number(res.usage.outputTokens) || 0)} tokens`
          const n = this.pushRaw('summary', s, text, { sound })
          this.lastSummary = { seq: n.seq, sessionId: s.id, title, text: n.text, createdAt: n.createdAt }
        } else {
          const cur = this.tracker.sessions.get(id) || s
          const view = this.viewSession(cur, Date.now())
          this.pushRaw('summary', s, `没能生成「${title}」的 AI 摘要（${cleanLine(res?.error || '未知原因', 40)}）。它现在：${view.activity}。`, { sound: null })
        }
      })
      .catch((err) => {
        if (this.disposed) return
        this.pushRaw('summary', s, `没能生成「${title}」的 AI 摘要（${cleanLine(String(err?.message || err), 40)}）。`, { sound: null })
      })
      .finally(() => { this.summaryInflight.delete(id) })
  }

  composeEta(s, now, overrideAi = null) {
    const mode = this.config.eta.mode
    if (mode === 'off') return null
    let ai = overrideAi
    if (!ai && mode === 'llm' && s.aiEstimate && s.aiEstimate.turn === s.turn) {
      const age = now - s.aiEstimate.at
      if (age < Math.max(180000, this.config.report.intervalMin * 60000 * 2)) ai = s.aiEstimate
    }
    if (mode === 'llm' && ai && Number.isFinite(ai.etaLowMs) && Number.isFinite(ai.etaHighMs) && ai.etaHighMs > 0) {
      const since = overrideAi ? 0 : Math.max(0, now - ai.at)
      let low = Math.max(0, ai.etaLowMs - since)
      let high = Math.max(0, ai.etaHighMs - since)
      const eta = high <= 0
        ? { source: 'llm', lowMs: 0, highMs: 0, overdue: true, percent: ai.percent ?? null }
        : { source: 'llm', lowMs: low, highMs: Math.max(low + 1000, high), overdue: false, percent: ai.percent ?? null }
      eta.text = formatEta(eta)
      return eta
    }
    const local = computeLocalEta({
      stats: this.stats.data, cwd: s.cwd, state: s.state, toolName: s.toolName,
      turnStartedAt: s.turnStartedAt, toolStartedAt: s.toolStartedAt, now,
    })
    if (!local) return null
    local.text = formatEta(local)
    return local
  }

  localDoing(s, now) {
    if (s.state === 'working') {
      const label = toolLabel(s.toolName)
      return `正在${label}${s.toolDetail ? ' ' + s.toolDetail : ''}`
    }
    return s.outputting && now <= s.outputUntil + 400 ? '正在写回复' : '正在思考下一步'
  }

  emitProgress(s, now, ai = null) {
    const elapsedMs = Math.max(0, now - (s.turnStartedAt || now))
    const doing = ai?.say ? cleanLine(ai.say, 80) : this.localDoing(s, now)
    const eta = this.composeEta(s, now, ai)
    this.emitNotification('progress', s, {
      title: s.title || '对话', doing, detail: s.toolDetail || '', tool: toolLabel(s.toolName),
      elapsed: formatClock(elapsedMs), eta: eta?.text || '',
    })
  }

  scheduleProgress(s, now) {
    const cfg = this.config
    const wantOutput = cfg.bubble.events.progress !== false || (cfg.sound.enabled && cfg.sound.events.progress !== false)
    const wantSummary = cfg.aiSummary.enabled
    const wantEta = cfg.eta.mode === 'llm'
    if (!wantOutput && !wantEta) return
    if (!wantSummary && !wantEta) { this.emitProgress(s, now); return }
    if (this.aiInflight.has(s.id)) return
    this.aiInflight.add(s.id)
    const localEta = computeLocalEta({
      stats: this.stats.data, cwd: s.cwd, state: s.state, toolName: s.toolName,
      turnStartedAt: s.turnStartedAt, toolStartedAt: s.toolStartedAt, now,
    })
    summarizeWithLlm({ ctx: this.ctx, cfg, session: s, now, localEtaText: localEta ? formatEta(localEta) : '' })
      .then((res) => {
        if (this.disposed) return
        const at = Date.now()
        if (res?.usage) { try { this.stats.addAiUsage(res.usage) } catch {} }
        const cur = this.tracker.sessions.get(s.id)
        if (!cur || !cur.running || !(cur.state === 'thinking' || cur.state === 'working')) return
        if (res?.ok) {
          cur.aiEstimate = { turn: cur.turn, at, say: res.say || '', etaLowMs: res.etaLowMs ?? null, etaHighMs: res.etaHighMs ?? null, percent: res.percent ?? null }
          if (wantOutput) {
            const aiForText = res.say ? { say: res.say } : null
            const elapsedMs = Math.max(0, at - (cur.turnStartedAt || at))
            const doing = res.say ? cleanLine(res.say, 80) : this.localDoing(cur, at)
            const eta = this.composeEta(cur, at, res.etaHighMs ? { ...cur.aiEstimate, at } : null)
            this.emitNotification('progress', cur, { title: cur.title || '对话', doing, detail: cur.toolDetail || '', tool: toolLabel(cur.toolName), elapsed: formatClock(elapsedMs), eta: eta?.text || '' })
            void aiForText
          }
        } else {
          this.warnOnce('ai-summary:' + (res?.error || 'unknown'), res?.error || 'failed')
          if (wantOutput) this.emitProgress(cur, at)
        }
      })
      .catch((err) => {
        this.warnOnce('ai-summary', err)
        if (!this.disposed && wantOutput) { const cur = this.tracker.sessions.get(s.id); if (cur) this.emitProgress(cur, Date.now()) }
      })
      .finally(() => { this.aiInflight.delete(s.id) })
  }

  tick() {
    if (this.disposed) return
    this.tickCount++
    this.configStore.load()
    const now = Date.now()
    this.tickScheduled(now)
    if (this.tickCount % 5 === 1) this.ensureOverlay()
  }

  tickScheduled(now) {
    const cfg = this.config
    const mode = cfg.tracking.mode
    const intervalMs = Math.max(1, cfg.report.intervalMin) * 60000
    if (mode === 'tiled') {
      this.rotation.sig = ''; this.fixed.key = ''; this.spotlightId = null
      return
    }
    if (mode === 'fixed') {
      let id = cfg.tracking.fixedId
      if (!id) id = this.tracker.latestActiveId()
      this.spotlightId = id || null
      const s = id ? this.tracker.sessions.get(String(id)) : null
      if (!s || !this.isReportable(s)) { this.fixed.key = ''; return }
      const key = `${s.id}:${s.turn}`
      if (this.fixed.key !== key) { this.fixed.key = key; this.fixed.nextDueAt = now + intervalMs }
      if (now >= this.fixed.nextDueAt) {
        this.fixed.nextDueAt = now + intervalMs
        this.scheduleProgress(s, now)
      }
      return
    }
    // rotate：轮换。每个进行中的会话仍然每 intervalMin 分钟被播报一次，
    // 但 n 个会话会按 interval/n 的间隔错开，于是同一分钟最多只冒出一个气泡。
    const active = this.tracker.rotationActive()
    const n = active.length
    if (!n) { this.rotation.sig = ''; this.rotation.nextDueAt = 0; return }
    const sig = active.map((s) => s.id).join(',') + '|' + cfg.report.intervalMin
    const period = Math.max(5000, intervalMs / n)
    if (sig !== this.rotation.sig) {
      this.rotation.sig = sig
      this.rotation.pointer = this.rotation.pointer % n
      this.rotation.nextDueAt = now + period
      if (!this.spotlightId || (!this.tracker.sessions.has(this.spotlightId) && !cfg.tracking.fixedId)) this.spotlightId = active[0].id
    }
    if (!this.spotlightId) this.spotlightId = active[0].id
    if (now >= this.rotation.nextDueAt) {
      const s = active[this.rotation.pointer % n]
      this.rotation.pointer = (this.rotation.pointer + 1) % n
      this.rotation.nextDueAt = now + period
      this.spotlightId = s.id
      this.scheduleProgress(s, now)
    }
  }

  isReportable(s) {
    return !!s && s.running && (s.state === 'thinking' || s.state === 'working')
  }

  viewSession(s, now) {
    const waiting = WAITING.has(s.state)
    const active = ACTIVE.has(s.state)
    let activity = '空闲中'
    let timeText = ''
    if (s.state === 'thinking') activity = s.outputting && now <= s.outputUntil + 500 ? '正在写回复' : '正在思考'
    else if (s.state === 'working') activity = `正在${toolLabel(s.toolName)}${s.toolDetail ? ' · ' + s.toolDetail : ''}`
    else if (s.state === 'waiting_approval') {
      const p = [...s.pendingApprovals.values()][0]
      activity = `等你审批 · ${p ? toolLabel(p.toolName) : '操作'}`
    } else if (s.state === 'waiting_question') activity = '有个问题想问你'
    else if (s.state === 'done') activity = '任务完成'
    else if (s.state === 'error') activity = '出错了'
    else if (s.state === 'stopped') activity = '已停止'

    if (active) {
      const origin = waiting ? ([...s.pendingApprovals.values()][0]?.since || [...s.pendingQuestions.values()][0]?.since || s.lastActivityAt) : (s.turnStartedAt || s.lastActivityAt)
      timeText = (waiting ? '已等 ' : '已用 ') + formatClock(Math.max(0, now - origin))
    } else if (FINISHED.has(s.state)) {
      timeText = '用时 ' + formatClock(s.turnDurationMs || 0)
    } else if (s.state === 'idle') {
      timeText = s.title ? '现在空闲' : ''
    }

    const eta = active && !waiting ? this.composeEta(s, now) : null
    const pa = [...s.pendingApprovals.values()][0]
    const pq = [...s.pendingQuestions.values()][0]
    return {
      id: s.id, title: s.title || '未命名对话', state: s.state, activity, timeText,
      eta: eta ? { ...eta, text: formatEta(eta) } : null, etaText: eta?.text || '',
      active, running: !!s.running,
      pendingApproval: pa ? { toolName: pa.toolName, toolLabel: toolLabel(pa.toolName), reason: pa.reason || '', since: pa.since } : null,
      pendingQuestion: pq ? { text: pq.text || '', since: pq.since } : null,
      updatedAt: s.lastActivityAt,
    }
  }

  getSnapshot() {
    const cfg = this.config
    const now = Date.now()
    const list = []
    for (const s of this.tracker.sessions.values()) {
      const active = ACTIVE.has(s.state)
      const recent = FINISHED.has(s.state) && s.doneAt && now - s.doneAt < RETAIN_MS
      const isFixed = cfg.tracking.mode === 'fixed' && cfg.tracking.fixedId === s.id
      if (active || recent || isFixed) list.push(this.viewSession(s, now))
    }
    list.sort((a, b) => a.updatedAt - b.updatedAt)
    const m = cfg.tracking.mode
    let spotlight = m === 'tiled' ? null : this.spotlightId
    if (m === 'fixed') spotlight = cfg.tracking.fixedId || this.spotlightId
    if (m !== 'tiled' && (!spotlight || !list.some((x) => x.id === spotlight))) {
      const active = list.filter((x) => x.active)
      spotlight = active[active.length - 1]?.id || list[list.length - 1]?.id || spotlight || null
    }
    const choices = [...this.tracker.sessions.values()].map((s) => ({ id: s.id, title: s.title || '未命名对话', state: s.state, active: ACTIVE.has(s.state) }))
    return {
      ok: true, version: this.version, serverTime: now, maxNotifSeq: this.notifSeq,
      mode: m, spotlightId: spotlight, config: cfg, sessions: list,
      notifications: this.notifications, choices, aiUsage: this.stats.data.ai, lastSummary: this.lastSummary, command: this.overlayCommand,
    }
  }

  // ---------------- DSH 页面里的启动按钮所用的小型同源 API ----------------

  overlayRunning() {
    return !!(this.overlayPid && this.isAlive(this.overlayPid))
  }

  sendOverlayCommand(type) {
    this.overlayCommand = { seq: Date.now(), type }
  }

  /** DSH 内的启动按钮：清掉“用户退出”标记，恢复启用/显示，必要时拉起桌宠。 */
  startOverlayForUser(commandType = 'show') {
    this.userQuit = false
    try {
      const cur = this.configStore.value
      this.configStore.save({ ...cur, enabled: true, ui: { ...cur.ui, hidden: false } })
    } catch (err) { this.warnOnce('start-save', err) }
    const alive = this.overlayRunning()
    if (alive) {
      this.sendOverlayCommand(commandType)
      return false
    }
    this.overlayPid = 0
    if (commandType === 'open-settings') this.sendOverlayCommand('open-settings')
    this.ensureOverlay()
    return true
  }

  registerWebApi() {
    // webServer 服务可能在插件 apply 时还没就绪。之前这里同步 ctx.get('webServer') 拿到 undefined 就放弃，
    // 之后再也不注册 → 侧栏按钮的 /status、/start 全部 404（点击“启动桌宠”毫无反应）。
    // 改为用 ctx.inject 等 service 就绪后再挂路由（与 dsh-closure-skin 相同做法），并保留同步回退。
    const install = (webServer) => {
      if (this.disposed) return
      if (!webServer || typeof webServer.register !== 'function') { this.warnOnce('web-routes', 'webServer unavailable'); return }
      this.webRoutes = false
      const prefix = '/status-pet/api'
      const sendJson = (res, status, obj) => {
        res.statusCode = status
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.end(JSON.stringify(obj))
      }
      const add = (name, method, handler) => {
        try {
          const dispose = webServer.register({
            kind: 'exact', path: prefix + name,
            handler: async (req, res) => {
              try {
                const headers = req.headers || {}
                if (String(headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') { sendJson(res, 403, { ok: false, error: 'cross-site' }); return }
                const origin = headers.origin
                if (typeof origin === 'string' && origin && origin !== 'null') {
                  try { if (new URL(origin).host.toLowerCase() !== String(headers.host || '').toLowerCase()) { sendJson(res, 403, { ok: false, error: 'origin' }); return } } catch { sendJson(res, 403, { ok: false, error: 'origin' }); return }
                }
                if (req.method !== method) { sendJson(res, 405, { ok: false, error: 'method' }); return }
                await handler(req, res)
              } catch (err) {
                this.warnOnce('web-route:' + name, err)
                try { sendJson(res, 500, { ok: false, error: 'internal' }) } catch {}
              }
            },
          })
          if (typeof dispose === 'function') this.disposers.push(dispose)
        } catch (err) { this.warnOnce('web-route:' + name, err) }
      }
      add('/status', 'GET', (req, res) => {
        const running = this.overlayRunning()
        sendJson(res, 200, { ok: true, running, hidden: running ? !!this.config.ui.hidden : false, userQuit: !!this.userQuit, version: this.version })
      })
      add('/start', 'POST', (req, res) => {
        const spawned = this.startOverlayForUser('show')
        sendJson(res, 200, { ok: true, running: true, spawned, version: this.version })
      })
      add('/open-settings', 'POST', (req, res) => {
        const spawned = this.startOverlayForUser('open-settings')
        sendJson(res, 200, { ok: true, running: true, spawned, version: this.version })
      })
      this.webRoutes = true
    }
    try {
      if (typeof this.ctx.inject === 'function') {
        this.ctx.inject(['webServer'], (injected) => {
          const ws = injected && (injected.webServer || (typeof injected.get === 'function' ? injected.get('webServer') : null))
          install(ws)
        })
        return
      }
    } catch (err) { this.warnOnce('web-routes', err); return }
    let webServer = null
    try { webServer = typeof this.ctx.get === 'function' ? this.ctx.get('webServer') : this.ctx.webServer } catch {}
    install(webServer)
  }

  // ---------------- loopback HTTP ----------------

  startServer() {
    this.server = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url || '/', 'http://127.0.0.1')
        if (u.searchParams.get('token') !== this.token) { res.writeHead(403); res.end('forbidden'); return }
        if (req.method === 'GET' && u.pathname === '/state') {
          const body = JSON.stringify(this.getSnapshot())
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(body)
          return
        }
        if (req.method === 'GET' && u.pathname === '/status') {
          const running = this.overlayRunning()
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ ok: true, running, hidden: running ? !!this.config.ui.hidden : false, userQuit: !!this.userQuit, version: this.version, webRoutes: !!this.webRoutes }))
          return
        }
        if (req.method === 'POST' && (u.pathname === '/start' || u.pathname === '/open-settings')) {
          const spawned = this.startOverlayForUser(u.pathname === '/open-settings' ? 'open-settings' : 'show')
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, running: true, spawned, version: this.version }))
          return
        }
        if (req.method === 'POST' && u.pathname === '/hello') {
          const body = await readJsonBody(req)
          const pid = Number(body?.pid)
          if (Number.isInteger(pid) && pid > 0) { this.overlayPid = pid; this.persistRuntime() }
          res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}')
          return
        }
        if (req.method === 'POST' && u.pathname === '/exit') {
          this.userQuit = true
          res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}')
          return
        }
        if (req.method === 'POST' && u.pathname === '/config') {
          const body = await readJsonBody(req)
          const raw = body?.config ?? body
          if (!raw || typeof raw !== 'object') { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"ok":false,"error":"bad-config"}'); return }
          const saved = this.configStore.save(raw)
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: true, size: saved.ui.size }))
          return
        }
        if (req.method === 'POST' && u.pathname === '/summary') {
          const body = await readJsonBody(req)
          const id = String(body?.sessionId || '')
          let known = this.tracker.sessions.has(id)
          if (!known && id) {
            const sess = this.tracker.lookup(id)
            if (sess && !this.tracker.isChild(sess)) { this.tracker.getOrCreate(id, sess); known = true }
          }
          if (!known) { res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' }); res.end('{"ok":false,"error":"unknown-session"}'); return }
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); res.end('{"ok":true,"queued":true}')
          setImmediate(() => { try { this.runConversationSummary(id) } catch (err) { this.warnOnce('summary-run', err) } })
          return
        }
        res.writeHead(404); res.end('not found')
      } catch (err) {
        try { res.writeHead(500); res.end('error') } catch {}
      }
    })
    this.server.on('error', (err) => this.warnOnce('http', err))
    this.server.listen(0, '127.0.0.1', () => {
      try { this.port = this.server.address().port; this.persistRuntime(); this.ensureOverlay() } catch (err) { this.warnOnce('listen', err) }
    })
  }

  persistRuntime() {
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      const tmp = this.runtimeFile + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ port: this.port, token: this.token, pid: process.pid, overlayPid: this.overlayPid, version: this.version, startedAt: Date.now() }), 'utf8')
      fs.renameSync(tmp, this.runtimeFile)
    } catch (err) { this.warnOnce('runtime-file', err) }
  }

  isAlive(pid) {
    if (!pid) return false
    try { process.kill(pid, 0); return true } catch { return false }
  }

  ensureOverlay() {
    if (this.disposed || this.spawning) return
    if (this.config.enabled === false || this.userQuit) return
    if (this.overlayPid && this.isAlive(this.overlayPid)) return
    const dir = path.join(this.packageRoot, 'runtime')
    const exe = path.join(dir, 'StatusPet.exe')
    if (!fs.existsSync(exe)) { this.warnOnce('overlay-missing', exe); return }
    this.spawning = true
    try {
      const child = spawn(exe, [], { cwd: dir, detached: true, stdio: 'ignore', windowsHide: false, env: { ...process.env, DSH_STATUS_PET_HOME: this.dir } })
      child.on('error', (err) => { this.spawning = false; this.warnOnce('spawn', err) })
      child.on('exit', () => { this.spawning = false })
      child.unref()
      this.overlayPid = child.pid || 0
      if (this.overlayPid) this.persistRuntime()
    } catch (err) { this.warnOnce('spawn', err) }
    this.spawning = false
  }
}
