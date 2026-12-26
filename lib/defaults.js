// 默认配置、事件清单、台词模板与配置清洗（纯函数，可单测）

export const EVENTS = ['approval', 'question', 'done', 'error', 'progress']

export const DEFAULT_TEXTS = {
  approval: '审批来啦！「{title}」正在等你批准：{tool}。{reason}回来 DSH 看一趟吧～',
  question: '「{title}」有个问题想问你：{question}',
  done: '「{title}」搞定啦，用时 {duration}，可以回来验收了～',
  error: '呜…「{title}」出错了：{error}。回来看看吧',
  progress: '「{title}」{doing}，已用 {elapsed}。{eta}',
}

export const CONFIG_TEMPLATE_VARS = {
  approval: ['{title}', '{tool}', '{toolRaw}', '{reason}'],
  question: ['{title}', '{question}'],
  done: ['{title}', '{duration}'],
  error: ['{title}', '{error}'],
  progress: ['{title}', '{doing}', '{elapsed}', '{eta}', '{detail}', '{tool}'],
}

export const DEFAULT_CONFIG = {
  version: 1,
  enabled: true,
  tracking: { mode: 'rotate', fixedId: '' },
  report: { intervalMin: 3 },
  eta: { mode: 'local' },
  aiSummary: { enabled: false, provider: '', model: '' },
  sound: {
    enabled: true,
    volume: 65,
    events: { approval: true, question: true, done: true, error: true, progress: true },
  },
  bubble: {
    events: { approval: true, question: true, done: true, error: true, progress: true },
    seconds: { approval: 18, question: 18, done: 14, error: 14, progress: 10 },
  },
  texts: { ...DEFAULT_TEXTS },
  ui: { size: 132, x: null, y: null, hidden: false, snap: true, restAfterSec: 20 },
}

function clone(v) {
  return JSON.parse(JSON.stringify(v))
}

function bool(v, fallback) {
  return typeof v === 'boolean' ? v : fallback
}

function str(v, fallback, max = 600) {
  return typeof v === 'string' ? v.slice(0, max) : fallback
}

function num(v, fallback, min, max) {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** 把磁盘上可能缺字段 / 被手改坏的配置补全成合法配置。 */
export function normalizeConfig(raw) {
  const d = clone(DEFAULT_CONFIG)
  if (!raw || typeof raw !== 'object') return d
  const out = d
  out.enabled = bool(raw.enabled, d.enabled)

  const t = raw.tracking || {}
  out.tracking.mode = ['rotate', 'fixed', 'tiled'].includes(t.mode) ? t.mode : d.tracking.mode
  out.tracking.fixedId = str(t.fixedId, '', 200)

  const r = raw.report || {}
  out.report.intervalMin = Math.round(num(r.intervalMin, d.report.intervalMin, 1, 60))

  const e = raw.eta || {}
  out.eta.mode = ['off', 'local', 'llm'].includes(e.mode) ? e.mode : d.eta.mode

  const a = raw.aiSummary || {}
  out.aiSummary.enabled = bool(a.enabled, false)
  out.aiSummary.provider = str(a.provider, '', 80)
  out.aiSummary.model = str(a.model, '', 120)

  const s = raw.sound || {}
  out.sound.enabled = bool(s.enabled, true)
  out.sound.volume = Math.round(num(s.volume, d.sound.volume, 0, 100))
  for (const k of EVENTS) out.sound.events[k] = bool(s.events?.[k], d.sound.events[k])

  const b = raw.bubble || {}
  for (const k of EVENTS) {
    out.bubble.events[k] = bool(b.events?.[k], d.bubble.events[k])
    out.bubble.seconds[k] = Math.round(num(b.seconds?.[k], d.bubble.seconds[k], 3, 60))
  }

  const x = raw.texts || {}
  for (const k of EVENTS) out.texts[k] = str(x[k], d.texts[k], 500)

  const u = raw.ui || {}
  out.ui.size = Math.round(num(u.size, d.ui.size, 72, 240))
  out.ui.x = typeof u.x === 'number' && Number.isFinite(u.x) ? u.x : null
  out.ui.y = typeof u.y === 'number' && Number.isFinite(u.y) ? u.y : null
  out.ui.hidden = bool(u.hidden, d.ui.hidden)
  out.ui.snap = bool(u.snap, d.ui.snap)
  out.ui.restAfterSec = Math.round(num(u.restAfterSec, d.ui.restAfterSec, 5, 300))
  return out
}

/** `{name}` 变量替换；未知变量替换为空串。 */
export function renderTemplate(template, vars) {
  return String(template ?? '').replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (_, name) => {
    const v = vars?.[name]
    return v === undefined || v === null ? '' : String(v)
  })
}
