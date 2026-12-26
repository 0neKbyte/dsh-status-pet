import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig, renderTemplate, DEFAULT_TEXTS } from '../lib/defaults.js'
import { computeLocalEta, formatEta, formatClock, formatDuration, percentile } from '../lib/estimate.js'
import { toolLabel, summarizeArgs, extractText, makeTitle, cleanLine } from '../lib/describe.js'
import { summarizeWithLlm, summarizeConversation } from '../lib/summary.js'
import { Tracker } from '../lib/tracker.js'

test('normalizeConfig 补全、夹紧并清洗坏配置', () => {
  const n = normalizeConfig({
    tracking: { mode: 'wat', fixedId: 123 }, report: { intervalMin: 999 }, eta: { mode: 'psychic' },
    sound: { enabled: 'yes', volume: -20, events: { done: false } },
    bubble: { events: { progress: false }, seconds: { progress: 1 } },
    texts: { done: '', approval: 42 }, aiSummary: { enabled: true },
    ui: { size: 999, x: 'left', y: 10, snap: false, hidden: true },
  })
  assert.equal(n.tracking.mode, 'rotate')
  assert.equal(n.tracking.fixedId, '')
  assert.equal(n.report.intervalMin, 60)
  assert.equal(n.eta.mode, 'local')
  assert.equal(n.sound.enabled, true)
  assert.equal(n.sound.volume, 0)
  assert.equal(n.sound.events.done, false)
  assert.equal(n.bubble.events.progress, false)
  assert.equal(n.bubble.seconds.progress, 3)
  assert.equal(n.texts.done, '')
  assert.equal(n.texts.approval, DEFAULT_TEXTS.approval)
  assert.equal(n.aiSummary.enabled, true)
  assert.equal(n.ui.size, 240)
  assert.equal(n.ui.x, null)
  assert.equal(n.ui.y, 10)
  assert.equal(n.ui.snap, false)
  assert.equal(n.ui.hidden, true)
  assert.equal(n.ui.restAfterSec, 20)
  assert.equal(normalizeConfig({ ui: { restAfterSec: 999 } }).ui.restAfterSec, 300)
  assert.equal(normalizeConfig({ ui: { restAfterSec: 1 } }).ui.restAfterSec, 5)
  assert.equal(normalizeConfig(null).tracking.mode, 'rotate')
})

test('renderTemplate 替换已知变量，未知变量为空', () => {
  assert.equal(renderTemplate('「{title}」{doing}，已用 {elapsed}。{nope}', { title: 'A', doing: '改代码', elapsed: '1:05' }), '「A」改代码，已用 1:05。')
  assert.equal(renderTemplate('', {}), '')
})

test('本地 ETA：同一项目历史耗时的四分位区间', () => {
  const stats = { turns: [
    { durMs: 60000, cwd: 'A' }, { durMs: 120000, cwd: 'A' }, { durMs: 180000, cwd: 'A' }, { durMs: 90000, cwd: 'B' },
  ], tools: {} }
  const now = 1_000_000
  const eta = computeLocalEta({ stats, cwd: 'A', state: 'thinking', turnStartedAt: now - 70000, now })
  assert.equal(eta.source, 'history')
  assert.equal(eta.sampleCount, 3)
  assert.equal(eta.lowMs, 20000)
  assert.equal(eta.highMs, 80000)
  assert.equal(eta.overdue, false)
  assert.equal(formatEta(eta), '预计还要 1–2 分钟')
  assert.equal(percentile([1, 2, 3, 4], 0.25), 1.75)
})

test('本地 ETA：超过历史 75 分位只说快结束，数据不足不硬猜', () => {
  const stats = { turns: [{ durMs: 60000, cwd: 'A' }, { durMs: 120000, cwd: 'A' }, { durMs: 180000, cwd: 'A' }], tools: {} }
  const now = 5_000_000
  const late = computeLocalEta({ stats, cwd: 'A', state: 'working', turnStartedAt: now - 200000, now })
  assert.equal(late.overdue, true)
  assert.match(formatEta(late), /比平时稍久/)
  assert.equal(computeLocalEta({ stats: { turns: [], tools: {} }, cwd: 'A', state: 'thinking', turnStartedAt: now - 1000, now }), null)
  assert.equal(computeLocalEta({ stats, cwd: 'A', state: 'waiting_approval', turnStartedAt: now - 1000, now }), null)
  // 没有整轮历史时，用当前工具自己的历史兜底
  const tool = computeLocalEta({ stats: { turns: [], tools: { pwsh: [10000, 20000] } }, cwd: 'A', state: 'working', toolName: 'pwsh', turnStartedAt: now - 5000, toolStartedAt: now - 5000, now })
  assert.equal(tool.source, 'tool')
  assert.equal(tool.lowMs, 7500)
  assert.equal(tool.highMs, 12500)
  assert.equal(formatEta(tool), '预计还要 15 秒左右')
  assert.equal(formatEta({ source: 'llm', lowMs: 180000, highMs: 420000, overdue: false }), '预计还要 3–7 分钟（AI 估算）')
  assert.equal(formatEta(null), '')
})

test('时间格式', () => {
  assert.equal(formatClock(125000), '2:05')
  assert.equal(formatClock(-5), '0:00')
  assert.equal(formatDuration(48000), '48 秒')
  assert.equal(formatDuration(125000), '2 分 5 秒')
  assert.equal(formatDuration(120000), '2 分钟')
})

test('工具名与参数摘要说人话', () => {
  assert.equal(toolLabel('pwsh'), '执行命令')
  assert.equal(toolLabel('apply_patch'), '改文件')
  assert.equal(toolLabel('mcp__aseprite__draw'), '画像素图')
  assert.equal(toolLabel('mystery_tool'), '使用 mystery_tool')
  assert.equal(toolLabel(''), '处理中')
  assert.equal(summarizeArgs('{"command":"npm test && echo hi"}', 'pwsh'), 'npm test && echo hi')
  assert.equal(summarizeArgs('{"file_path":"D:\\\\proj\\\\src\\\\battle_scene.gd"}', 'edit'), 'battle_scene.gd')
  assert.equal(summarizeArgs({ input: '*** Begin Patch\n*** Update File: src/a.js\n@@\n' }, 'apply_patch'), 'a.js')
  assert.equal(summarizeArgs('{"query":"deepseek harness 插件"}', 'web_search'), 'deepseek harness 插件')
  assert.equal(cleanLine('a'.repeat(80), 10), 'aaaaaaaaa…')
  assert.equal(extractText([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }]), 'a\nb')
  assert.equal(extractText('plain'), 'plain')
  assert.equal(makeTitle('  帮我   修一下   bug  '), '帮我 修一下 bug')
})

test('AI 摘要：注入的假 llm 流 → 去尾标点、保留估算和 usage（不发真实请求）', async () => {
  let captured = null
  const llm = {
    async *stream(opts) {
      captured = opts
      yield { type: 'text-delta', text: '{"say":"正在补登录接口的重试逻辑。"' }
      yield { type: 'text-delta', text: ',"eta_low_sec":30,"eta_high_sec":90,"percent":40}' }
      yield { type: 'usage', usage: { inputTokens: 850, outputTokens: 140 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = { get: (name) => name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-flash' }) } : undefined }
  const now = Date.now()
  const session = {
    title: '插件/测试', cwd: 'D:\\proj', state: 'working', turn: 2, turnStartedAt: now - 70000, toolName: 'edit', toolDetail: 'login.js',
    firstUserText: '给登录接口补重试逻辑并写测试', recentTools: [{ name: 'edit', args: 'login.js' }], lastAssistantText: '', lastModel: null,
  }
  const res = await summarizeWithLlm({ ctx, cfg: { aiSummary: { provider: '', model: '' } }, session, now, localEtaText: '预计还要 1–2 分钟' })
  assert.equal(res.ok, true)
  assert.equal(res.say, '正在补登录接口的重试逻辑')
  assert.equal(res.etaLowMs, 30000)
  assert.equal(res.etaHighMs, 90000)
  assert.equal(res.percent, 40)
  assert.equal(res.usage.inputTokens, 850)
  assert.equal(captured.provider, 'deepseek-account')
  assert.equal(captured.model, 'deepseek-flash')
  assert.equal(captured.reasoningEffort, 'low')
  assert.match(captured.messages[0].content[0].text, /login\.js/)
  const bad = { get: () => ({ async *stream() { throw new Error('boom') } }) }
  const failed = await summarizeWithLlm({ ctx: bad, cfg: { aiSummary: {} }, session, now })
  assert.equal(failed.ok, false)
  const missing = await summarizeWithLlm({ ctx: { get: () => undefined }, cfg: { aiSummary: {} }, session, now })
  assert.equal(missing.ok, false)
  assert.equal(missing.error, 'llm-unavailable')
})

function makeTracker(agents = [{ id: 's1', status: 'running' }]) {
  const now = Date.now()
  const events = [
    { type: 'user/message', seq: 1, time: now - 5000, data: { role: 'user', content: [{ type: 'text', text: '帮我修一下登录重试' }] } },
    { type: 'turn/start', seq: 2, time: now - 5000, data: { turn: 1 } },
    { type: 'tool/call', seq: 3, time: now - 3000, data: { turn: 1, step: 1, callId: 'c1', name: 'pwsh', arguments: '{"command":"npm test"}' } },
  ]
  const sess = { id: 's1', header: { cwd: 'D:\\proj', agentPreset: 'standard' }, seq: 4, snapshotEvents: () => events, eventAt: (i) => events[i] }
  const ctx = { get: (name) => name === 'sessions' ? { get: (id) => id === 's1' ? sess : undefined, list: () => [sess] } : name === 'agents' ? { list: () => agents } : undefined }
  const stats = { tools: [], turns: [], addTool(name, dur) { this.tools.push({ name, dur }) }, addTurn(t) { this.turns.push(t) } }
  const hooks = { finished: [], errors: [], turns: [], onFinished: (s, k) => hooks.finished.push([s.id, k]), onUserTurn: (s) => hooks.turns.push(s.id), onError: (w, e) => hooks.errors.push(String(e)) }
  return { tracker: new Tracker({ ctx, stats, hooks }), sess, stats, hooks, events, now }
}

test('Tracker：启动补全、标题权威来源、不把旧日志尾巴当成还在跑', () => {
  const { tracker, events } = makeTracker([{ id: 's1', status: 'running' }])
  tracker.hydrate()
  const s = tracker.sessions.get('s1')
  assert.equal(s.title, '帮我修一下登录重试')
  assert.equal(s.firstUserText, '帮我修一下登录重试')
  assert.equal(s.state, 'working')
  assert.equal(s.running, true)
  assert.equal(s.toolDetail, 'npm test')
  // agent 列表说已经空闲：hydrate 必须纠正
  const second = makeTracker([{ id: 's1', status: 'idle' }])
  second.tracker.hydrate()
  assert.equal(second.tracker.sessions.get('s1').state, 'idle')
  assert.equal(second.tracker.sessions.get('s1').running, false)
  // session/title 事件是权威标题，之后的 system-reminder 用户消息不能覆盖标题
  tracker.onSessionEvent(second.sess, { type: 'session/title', time: Date.now(), data: { title: '插件/登录重试修复', source: { kind: 'user' } } })
  assert.equal(s.title, '插件/登录重试修复')
  tracker.onSessionEvent(second.sess, { type: 'user/message', time: Date.now(), data: { role: 'user', content: [{ type: 'text', text: '<system-reminder> Timed out </system-reminder>' }] } })
  assert.equal(s.title, '插件/登录重试修复')
  assert.equal(s.firstUserText, '帮我修一下登录重试')
  void events
})

test('Tracker：一轮任务的状态流转与耗时入库', () => {
  const { tracker, sess, stats, hooks, now } = makeTracker([])
  // 不走 hydrate，模拟一次全新会话
  tracker.onSessionEvent(sess, { type: 'user/message', time: now - 5000, data: { content: [{ type: 'text', text: '帮我看看这个 bug' }] } })
  let s = tracker.sessions.get('s1')
  assert.equal(s.state, 'thinking')
  assert.equal(hooks.turns.length, 1)
  tracker.onSessionEvent(sess, { type: 'turn/start', time: now - 4000, data: { turn: 1 } })
  tracker.onSessionEvent(sess, { type: 'tool/call', time: now - 3000, data: { callId: 'c1', name: 'pwsh', arguments: '{"command":"npm test"}' } })
  assert.equal(s.state, 'working')
  assert.equal(s.toolDetail, 'npm test')
  assert.equal(tracker.rotationActive().length, 1)
  tracker.onSessionEvent(sess, { type: 'tool/result', time: now - 1000, data: { message: { toolCallId: 'c1', isError: false } } })
  assert.equal(s.state, 'thinking')
  assert.deepEqual(stats.tools, [{ name: 'pwsh', dur: 2000 }])
  // 等待审批期间不参与定时轮换
  tracker.addApproval('s1', { key: 'a1', toolName: 'pwsh', reason: '', since: now })
  assert.equal(s.state, 'waiting_approval')
  assert.equal(tracker.rotationActive().length, 0)
  tracker.removeApproval('s1', 'a1')
  assert.equal(s.state, 'thinking')
  tracker.addQuestion('s1', { key: 'q1', text: '选哪个？', since: now })
  assert.equal(s.state, 'waiting_question')
  tracker.removeQuestion('s1', 'q1')
  assert.equal(s.state, 'thinking')
  tracker.onSessionEvent(sess, { type: 'assistant/message', time: now - 500, data: { message: { role: 'assistant', content: [{ type: 'text', text: '已经修好了。' }], source: { provider: 'deepseek-account', model: 'deepseek-flash' } } } })
  assert.equal(s.lastAssistantText, '已经修好了。')
  assert.equal(s.lastModel.model, 'deepseek-flash')
  tracker.onSessionEvent(sess, { type: 'turn/end', time: now, data: { turn: 1, reason: { kind: 'completed' } } })
  assert.equal(s.state, 'done')
  assert.equal(s.running, false)
  assert.equal(stats.turns.length, 1)
  assert.ok(stats.turns[0].durMs > 3900 && stats.turns[0].durMs < 4100)
  assert.deepEqual(hooks.finished, [['s1', 'done']])
  // 异常结束 → error 通知；错误信息进 lastErrorText
  tracker.onSessionEvent(sess, { type: 'turn/start', time: now + 1000, data: { turn: 2 } })
  tracker.onSessionEvent(sess, { type: 'turn/end', time: now + 2000, data: { turn: 2, reason: { kind: 'error', error: { message: 'rate limit exceeded' } } } })
  assert.equal(s.state, 'error')
  assert.equal(s.lastErrorText, 'rate limit exceeded')
  assert.deepEqual(hooks.finished.at(-1), ['s1', 'error'])
  assert.equal(hooks.errors.length, 0)
})

test('Tracker：流式事件只驱动显示状态，不写历史', () => {
  const { tracker, sess, stats } = makeTracker([])
  tracker.onSessionEvent(sess, { type: 'turn/start', time: Date.now() - 1000, data: { turn: 1 } })
  const s = tracker.sessions.get('s1')
  tracker.onStream({ agent: { id: 's1' }, frame: { type: 'start' } })
  tracker.onStream({ agent: { id: 's1' }, frame: { type: 'chunk', chunk: { type: 'text-delta', text: '你' } } })
  assert.equal(s.outputting, true)
  assert.equal(s.state, 'thinking')
  tracker.onStream({ agent: { id: 's1' }, frame: { type: 'chunk', chunk: { type: 'reasoning-delta', text: '想' } } })
  assert.equal(s.outputting, false)
  tracker.onStream({ agent: { id: 's1' }, frame: { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } } })
  assert.equal(stats.turns.length, 0)
  assert.equal(stats.tools.length, 0)
})

test('按需对话总结：纯文本流、清理 Markdown 记号、带回 usage', async () => {
  let captured = null
  const llm = {
    async *stream(opts) {
      captured = opts
      yield { type: 'text-delta', text: '## 摘要\n' }
      yield { type: 'text-delta', text: '你在给桌宠加一个按需总结旧对话的入口。' }
      yield { type: 'text-delta', text: '目前已经接通本地宿主接口，正在验证气泡显示，没有卡在等审批。' }
      yield { type: 'usage', usage: { inputTokens: 1234, outputTokens: 210 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = { get: (name) => name === 'llm' ? llm : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-flash' }) } : undefined }
  const res = await summarizeConversation({ ctx, cfg: { aiSummary: {} }, session: { title: '桌宠', lastModel: null }, digest: '【会话标题】桌宠\n【最近用户消息】加总结入口' })
  assert.equal(res.ok, true)
  assert.match(res.text, /^摘要\n?你在给桌宠/)
  assert.doesNotMatch(res.text, /##/)
  assert.equal(res.usage.inputTokens, 1234)
  assert.equal(res.usage.outputTokens, 210)
  assert.equal(captured.provider, 'deepseek-account')
  assert.match(captured.system, /2–4 句/)
  assert.match(captured.messages[0].content[0].text, /加总结入口/)
  const failCtx = { get: () => ({ async *stream() { yield { type: 'text-delta', text: '' }; yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 0 } }; yield { type: 'finish', reason: { kind: 'stop' } } } }) }
  const empty = await summarizeConversation({ ctx: failCtx, cfg: { aiSummary: {} }, session: {}, digest: 'x' })
  assert.equal(empty.ok, false)
  assert.equal(empty.usage.inputTokens, 10)
})
