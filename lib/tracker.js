// 每个会话的状态机：只观察，不干预 DSH 的运行。
import { toolLabel, summarizeArgs, cleanLine, extractText, errorText, makeTitle } from './describe.js'

const ACTIVE = new Set(['thinking', 'working', 'waiting_approval', 'waiting_question'])
const FINISHED = new Set(['done', 'error', 'stopped'])
const WAITING = new Set(['waiting_approval', 'waiting_question'])

export class Tracker {
  /**
   * @param {{ ctx: any, stats: import('./stats.js').StatsStore, hooks?: any }} opts
   */
  constructor({ ctx, stats, hooks = {} }) {
    this.ctx = ctx
    this.stats = stats
    this.hooks = hooks
    this.sessions = new Map()
    this.seq = 0
  }

  lookup(id) {
    try { return this.service('sessions')?.get?.(id) } catch { return undefined }
  }

  service(name) {
    try { const s = typeof this.ctx?.get === 'function' ? this.ctx.get(name) : undefined; if (s) return s } catch {}
    try { return this.ctx?.[name] } catch { return undefined }
  }

  isChild(session) {
    const h = session?.header
    if (!h) return false
    return !!h.parentSession || h.origin === 'subagent' || h.origin === 'side'
  }

  getOrCreate(id, meta = null) {
    if (!id) return null
    let s = this.sessions.get(String(id))
    if (s) {
      if (meta) this.applyMeta(s, meta)
      return s
    }
    const sess = meta || this.lookup(id)
    if (sess && this.isChild(sess)) return null
    const now = Date.now()
    s = {
      id: String(id), title: '', cwd: String(sess?.header?.cwd || ''), preset: String(sess?.header?.agentPreset || ''),
      state: 'idle', running: false, outputting: false, outputUntil: 0,
      turn: 0, step: 0, turnStartedAt: 0, stepStartedAt: 0, doneAt: 0, turnDurationMs: 0,
      toolName: '', toolDetail: '', toolCallId: '', toolStartedAt: 0, toolCalls: new Map(),
      pendingApprovals: new Map(), pendingQuestions: new Map(),
      recentTools: [], lastAssistantText: '', firstUserText: '', lastErrorText: '', lastModel: null,
      firstSeenAt: now, lastActivityAt: now, firstSeenSeq: ++this.seq, aiEstimate: null,
    }
    this.sessions.set(s.id, s)
    if (sess) this.applyMeta(s, sess)
    return s
  }

  applyMeta(s, sess) {
    const cwd = sess?.header?.cwd
    if (typeof cwd === 'string' && cwd) {
      s.cwd = cwd
      if (!s.title && !s.firstUserText) s.title = makeTitle('', cwd.split(/[\\/]/).filter(Boolean).pop() || '')
    }
    if (sess?.header?.agentPreset) s.preset = String(sess.header.agentPreset)
  }

  /** 启动时把已经在跑的会话补齐：标题、当前轮次与工具。不会补发历史通知。 */
  hydrate() {
    let list = []
    try { list = this.service('sessions')?.list?.() || [] } catch { return }
    for (const sess of list) {
      try {
        if (!sess?.id || this.isChild(sess)) continue
        const s = this.getOrCreate(sess.id, sess)
        if (!s) continue
        const lastSeq = Number(sess.seq ?? 0)
        let firstUser = ''
        let lastTitle = ''
        let lastTurnStart = null, lastTurnEnd = null, lastToolCall = null, lastToolResult = null, lastAssistant = null
        const recent = []
        let events = []
        try { events = typeof sess.snapshotEvents === 'function' ? [...sess.snapshotEvents()] : [] } catch { events = [] }
        if (!events.length) {
          for (let i = 0; i <= lastSeq; i++) { try { const ev = sess.eventAt?.(i); if (ev) events.push(ev) } catch {} }
        }
		for (const ev of events) {
          if (!ev || !ev.type) continue
          if (ev.type === 'user/message' && !firstUser) firstUser = extractText(ev.data?.content)
          if (ev.type === 'session/title' && typeof ev.data?.title === 'string' && ev.data.title.trim()) lastTitle = ev.data.title.trim()
          if (ev.type === 'turn/start') lastTurnStart = ev
          else if (ev.type === 'turn/end') { lastTurnEnd = ev; recent.length = 0 }
          else if (ev.type === 'tool/call') { lastToolCall = ev; recent.push({ name: ev.data?.name, args: cleanLine(ev.data?.arguments, 300), at: ev.time || Date.now() }) }
          else if (ev.type === 'tool/result') { lastToolResult = ev }
          else if (ev.type === 'assistant/message') lastAssistant = ev
        }
        if (firstUser) {
          s.firstUserText = firstUser.slice(0, 500)
          s.title = makeTitle(firstUser, s.title || '对话')
        }
        if (lastTitle) s.title = lastTitle
        if (lastAssistant) {
          const txt = extractText(lastAssistant.data?.message?.content)
          if (txt) s.lastAssistantText = txt.slice(-1600)
          const src = lastAssistant.data?.message?.source
          if (src?.provider && src?.model) s.lastModel = { provider: src.provider, model: src.model }
        }
        if (lastTurnStart && (!lastTurnEnd || lastTurnStart.seq > lastTurnEnd.seq)) {
          const startedAt = lastTurnStart.time || Date.now()
          s.turn = Number(lastTurnStart.data?.turn) || 0
          s.turnStartedAt = startedAt
          s.running = true
          s.recentTools = recent.slice(-10)
          if (lastToolCall && (!lastToolResult || lastToolCall.seq > lastToolResult.seq)) {
            s.state = 'working'
            s.toolName = String(lastToolCall.data?.name || '')
            s.toolCallId = String(lastToolCall.data?.callId || '')
            s.toolStartedAt = lastToolCall.time || Date.now()
            s.toolDetail = summarizeArgs(lastToolCall.data?.arguments, s.toolName)
          } else {
            s.state = 'thinking'
          }
          s.lastActivityAt = Date.now()
        } else if (!s.title && s.cwd) {
          s.title = makeTitle('', s.cwd.split(/[\\/]/).filter(Boolean).pop() || '')
        }
      } catch { /* 单个会话补全失败不影响其它会话 */ }
    }
    // 用 live agents 的真实运行状态校正：旧日志里没收尾的 turn 不能一直当成“正在跑”。
    // 多窗口并行时，这里能同时看到好几位正在干活的 Agent。
    try {
      const live = this.service('agents')?.list?.() || []
      if (!live.length) return
      const runningIds = new Set(live.filter((a) => a?.status === 'running' || a?.running === true).map((a) => String(a.id)))
      for (const agent of live) {
        const id = agent?.id ? String(agent.id) : ''
        if (!id || !runningIds.has(id)) continue
        const s = this.sessions.get(id)
        if (s && (s.state === 'idle' || FINISHED.has(s.state))) {
          s.state = 'thinking'; s.running = true; s.turnStartedAt = s.turnStartedAt || Date.now(); s.lastActivityAt = Date.now()
        }
      }
      for (const s of this.sessions.values()) {
        if (s.running && (s.state === 'thinking' || s.state === 'working') && !runningIds.has(s.id)) {
          s.running = false; s.state = 'idle'; s.toolName = ''; s.toolDetail = ''; s.toolCallId = ''; s.toolCalls.clear()
        }
      }
    } catch {}
  }

  // ---------------- durable session events ----------------

  onSessionEvent(session, event) {
    try {
      if (!session?.id || !event?.type) return
      if (this.isChild(session)) return
      const now = Date.now()
      const s = this.getOrCreate(session.id, session)
      if (!s) return
      this.applyMeta(s, session)
      const d = event.data || {}
      if (event.type === 'session/title') {
        if (typeof d.title === 'string' && d.title.trim()) s.title = d.title.trim()
        s.lastActivityAt = now
        return
      }
      if (event.type === 'user/message') {
        const txt = extractText(d.content ?? d.message?.content ?? (typeof d === 'string' ? d : ''))
        // 只把第一条真正的用户输入当作会话标题的草稿；运行中注入的 system-reminder 不算。
        // DSH 自己生成标题后会发 session/title 事件，那才是权威标题。
        if (txt && !s.firstUserText && !/^<\s*system-reminder/i.test(txt.trim())) {
          s.firstUserText = txt.slice(0, 500)
          s.title = makeTitle(txt, s.title || '对话')
        }
        s.lastActivityAt = now
        if (s.state === 'idle' || FINISHED.has(s.state)) {
          s.state = 'thinking'; s.running = true; s.turnStartedAt = now; s.outputting = false
        }
        this.hooks.onUserTurn?.(s)
        return
      }
      if (event.type === 'turn/start') {
        s.turn = Number(d.turn) || s.turn + 1
        s.turnStartedAt = event.time || now
        s.doneAt = 0; s.turnDurationMs = 0; s.outputting = false; s.running = true; s.state = 'thinking'
        s.toolName = ''; s.toolDetail = ''; s.toolCallId = ''; s.toolCalls.clear(); s.recentTools = []; s.lastAssistantText = ''; s.lastErrorText = ''
        s.aiEstimate = null; s.lastActivityAt = now
        return
      }
      if (event.type === 'step/start') {
        s.step = Number(d.step) || s.step
        s.stepStartedAt = now
        if (!WAITING.has(s.state) && s.state !== 'working') s.state = 'thinking'
        return
      }
      if (event.type === 'tool/call') {
        const name = String(d.name || '')
        const callId = String(d.callId || '')
        const at = event.time || now
        s.state = s.pendingApprovals.size ? 'waiting_approval' : s.pendingQuestions.size ? 'waiting_question' : 'working'
        s.toolName = name; s.toolCallId = callId; s.toolStartedAt = at
        s.toolDetail = summarizeArgs(d.arguments, name)
        s.outputting = false; s.lastActivityAt = now
        if (callId) s.toolCalls.set(callId, { name, at })
        s.recentTools.push({ name, args: cleanLine(typeof d.arguments === 'string' ? d.arguments : JSON.stringify(d.arguments ?? ''), 300), at })
        if (s.recentTools.length > 14) s.recentTools.splice(0, s.recentTools.length - 14)
        return
      }
      if (event.type === 'tool/result') {
        const callId = String(d.message?.toolCallId || '')
        const called = s.toolCalls.get(callId)
        const endAt = event.time || now
        if (called) {
          this.stats.addTool(called.name, Math.max(0, endAt - called.at))
          s.toolCalls.delete(callId)
        }
        if (s.pendingApprovals.size === 0 && s.pendingQuestions.size === 0) {
          if (s.state === 'working' && (!s.toolCallId || s.toolCallId === callId)) {
            s.state = s.running || s.turnStartedAt ? 'thinking' : 'idle'
            s.toolName = ''; s.toolDetail = ''; s.toolCallId = ''; s.outputting = false
          }
        }
        s.lastActivityAt = now
        return
      }
      if (event.type === 'assistant/message') {
        const msg = d.message || {}
        const txt = extractText(msg.content)
        if (txt) s.lastAssistantText = txt.slice(-1600)
        const src = msg.source
        if (src?.provider && src?.model) s.lastModel = { provider: src.provider, model: src.model }
        if (!WAITING.has(s.state) && s.state !== 'working') s.state = 'thinking'
        s.outputting = false
        s.lastActivityAt = now
        return
      }
      if (event.type === 'tool/result') return
      if (event.type === 'turn/end') {
        this.finishTurn(s, d, event.time || now)
      }
    } catch (err) {
      this.hooks.onError?.('session/event', err)
    }
  }

  finishTurn(s, d, endAt) {
    const now = Date.now()
    const kind = String(d?.reason?.kind || 'completed')
    const dur = s.turnStartedAt ? Math.max(0, endAt - s.turnStartedAt) : 0
    s.running = false; s.outputting = false
    s.turnDurationMs = dur
    s.doneAt = now
    s.toolName = ''; s.toolDetail = ''; s.toolCallId = ''; s.toolCalls.clear()
    s.lastActivityAt = now
    let finalKind = 'stopped'
    if (kind === 'completed' || kind === 'max-tokens') {
      s.state = 'done'; finalKind = 'done'
      if (kind === 'completed') this.stats.addTurn({ durMs: dur, cwd: s.cwd, preset: s.preset, at: endAt })
    } else if (kind === 'error') {
      s.state = 'error'; finalKind = 'error'
      s.lastErrorText = errorText(d?.reason?.error) || s.lastErrorText || '未知错误'
    } else {
      s.state = 'stopped'; finalKind = 'stopped'
    }
    s.pendingApprovals.clear(); s.pendingQuestions.clear()
    this.hooks.onFinished?.(s, finalKind)
  }

  // ---------------- live stream / status ----------------

  onStream(payload) {
    try {
      const id = payload?.agent?.id || payload?.agent?.session?.id
      if (!id) return
      const sess = this.lookup(id)
      if (sess && this.isChild(sess)) return
      const frame = payload?.frame
      if (!frame) return
      const s = this.getOrCreate(id, sess && !this.isChild(sess) ? sess : null)
      if (!s) return
      const now = Date.now()
      if (frame.type === 'start') {
        if (!ACTIVE.has(s.state) || s.state === 'idle') { /* handled below */ }
        if (s.state === 'idle' || FINISHED.has(s.state)) {
          s.state = 'thinking'; s.turnStartedAt = s.turnStartedAt || now; s.outputting = false
        }
        s.running = true; s.lastActivityAt = now
        return
      }
      if (frame.type === 'end') return
      const chunk = frame.chunk
      if (!chunk) return
      if (chunk.type === 'text-delta') {
        s.outputting = true; s.outputUntil = now + 900
        if (!WAITING.has(s.state) && s.state !== 'working') s.state = 'thinking'
        s.running = true; s.lastActivityAt = now
      } else if (chunk.type === 'reasoning-delta') {
        s.outputting = false
        if (!WAITING.has(s.state) && s.state !== 'working') s.state = 'thinking'
        s.running = true; s.lastActivityAt = now
      } else if (chunk.type === 'tool-call-delta') {
        s.outputting = false
      } else if (chunk.type === 'finish') {
        s.outputting = false
      }
    } catch (err) {
      this.hooks.onError?.('agent/assistant-stream', err)
    }
  }

  onAgentStatus(payload) {
    try {
      const id = payload?.agent?.id
      if (!id) return
      const running = payload?.status === 'running'
      let s = this.sessions.get(String(id))
      if (!s) {
        if (!running) return
        const sess = this.lookup(id)
        if (!sess) return
        s = this.getOrCreate(id, sess)
      }
      if (!s) return
      s.running = running
      if (running && (s.state === 'idle' || FINISHED.has(s.state))) {
        s.state = 'thinking'; s.turnStartedAt = s.turnStartedAt || Date.now(); s.outputting = false; s.lastActivityAt = Date.now()
      }
    } catch (err) {
      this.hooks.onError?.('agent/status', err)
    }
  }

  onApiStatus(sessionId, running) {
    try {
      if (!sessionId) return
      let s = this.sessions.get(String(sessionId))
      if (!s) {
        if (!running) return
        const sess = this.lookup(sessionId)
        if (!sess) return
        s = this.getOrCreate(sessionId, sess)
      }
      if (!s) return
      s.running = !!running
      if (running && (s.state === 'idle' || FINISHED.has(s.state))) {
        s.state = 'thinking'; s.turnStartedAt = s.turnStartedAt || Date.now(); s.outputting = false; s.lastActivityAt = Date.now()
      }
    } catch {}
  }

  onAgentError(payload) {
    try {
      const id = payload?.agent?.id
      if (!id) return
      const s = this.sessions.get(String(id))
      if (s) s.lastErrorText = errorText(payload?.error) || s.lastErrorText
    } catch {}
  }

  // ---------------- approvals / questions ----------------

  addApproval(id, entry) {
    const s = this.getOrCreate(id)
    if (!s) return null
    s.pendingApprovals.set(entry.key, entry)
    s.state = 'waiting_approval'
    s.outputting = false
    s.lastActivityAt = Date.now()
    return entry
  }

  removeApproval(id, key) {
    const s = this.sessions.get(String(id))
    if (!s) return
    s.pendingApprovals.delete(key)
    s.lastActivityAt = Date.now()
    if (s.pendingApprovals.size === 0 && s.pendingQuestions.size === 0 && s.state === 'waiting_approval') {
      s.state = (s.running || s.turnStartedAt) ? 'thinking' : 'idle'
    }
  }

  addQuestion(id, entry) {
    const s = this.getOrCreate(id)
    if (!s) return null
    s.pendingQuestions.set(entry.key, entry)
    s.state = 'waiting_question'
    s.outputting = false
    s.lastActivityAt = Date.now()
    return entry
  }

  removeQuestion(id, key) {
    const s = this.sessions.get(String(id))
    if (!s) return
    s.pendingQuestions.delete(key)
    s.lastActivityAt = Date.now()
    if (s.pendingQuestions.size === 0 && s.pendingApprovals.size === 0 && s.state === 'waiting_question') {
      s.state = (s.running || s.turnStartedAt) ? 'thinking' : 'idle'
    }
  }

  // ---------------- queries ----------------

  /** 轮换模式里值得定时汇报的会话：真正在跑、且不是卡在等你的。 */
  rotationActive() {
    return [...this.sessions.values()]
      .filter((s) => s.running && (s.state === 'thinking' || s.state === 'working'))
      .sort((a, b) => a.firstSeenSeq - b.firstSeenSeq)
  }

  latestActiveId() {
    const act = [...this.sessions.values()].filter((s) => ACTIVE.has(s.state)).sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    return act[0]?.id || this.latestId()
  }

  latestId() {
    const all = [...this.sessions.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    return all[0]?.id || null
  }

  latestQuestionCandidate() {
    const all = [...this.sessions.values()].filter((s) => s.state === 'working' && s.toolName === 'ask_user_question').sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    return all[0] || null
  }
}

export { ACTIVE, FINISHED, WAITING }
