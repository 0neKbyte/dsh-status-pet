// 可选的 AI 进度旁白 / LLM 剩余时间估算。
// 这是独立于主对话之外的一笔小模型调用：不写入主会话、不打断正在干活的 Agent，
// 但确实会消耗额外的 token（用量记入 stats.json，设置面板可见）。
import { toolLabel, cleanLine } from './describe.js'
import { formatClock } from './estimate.js'

const SYSTEM_PROMPT = [
  '你是 DeepSeek Harness 的进度桌宠旁白，只在后台观察事件摘要，用简体中文对正在离开电脑的用户说一句当前进展。',
  '要求：只依据给出的摘要，不编造没出现过的文件、结论或完成度；口吻亲切自然，不夸张；不超过 48 个字；不要重复已经用时。',
  '同时估计整轮任务还剩多久（low/high 秒）和大致完成度 percent（0-100）。没有把握就填 null。',
  '只输出一个 JSON 对象，不要 Markdown 代码块：{"say":"...","eta_low_sec":number|null,"eta_high_sec":number|null,"percent":number|null}',
].join('\n')

function buildDigest(s, now, localEtaText) {
  const lines = []
  lines.push(`会话标题：${s.title || '未命名对话'}`)
  if (s.cwd) lines.push(`工作目录：${s.cwd}`)
  lines.push(`当前状态：${s.state === 'working' ? '正在执行工具' : '正在思考或生成回复'}，本轮已用 ${formatClock(now - (s.turnStartedAt || now))}，第 ${s.turn || 1} 轮。`)
  if (s.toolName) lines.push(`当前工具：${s.toolName}（${toolLabel(s.toolName)}）${s.toolDetail ? '：' + s.toolDetail : ''}`)
  if (localEtaText) lines.push(`本地历史参考：${localEtaText}`)
  if (s.firstUserText) lines.push('用户本轮/本会话最早的请求（截断）：' + cleanLine(s.firstUserText, 420))
  if (s.recentTools.length) {
    lines.push('最近调用过的工具（从旧到新）：')
    for (const t of s.recentTools.slice(-10)) lines.push(`- ${t.name}${t.args ? '：' + cleanLine(t.args, 140) : ''}`)
  }
  if (s.lastAssistantText) lines.push('最近一次助手回复片段（截断）：' + cleanLine(s.lastAssistantText.slice(-700), 700))
  return lines.join('\n')
}

function parseResult(text) {
  const cleaned = String(text || '').replace(/```(?:json)?/gi, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj
  try { obj = JSON.parse(cleaned.slice(start, end + 1)) } catch { return null }
  if (!obj || typeof obj !== 'object') return null
  const out = { say: '', etaLowMs: null, etaHighMs: null, percent: null }
  if (typeof obj.say === 'string') out.say = cleanLine(obj.say, 80)
  let lo = Number(obj.eta_low_sec), hi = Number(obj.eta_high_sec)
  if (Number.isFinite(lo) && Number.isFinite(hi) && lo >= 0 && hi >= 0) {
    if (lo > hi) [lo, hi] = [hi, lo]
    hi = Math.min(hi, 4 * 3600)
    lo = Math.min(lo, hi)
    if (hi > 0) { out.etaLowMs = Math.round(lo * 1000); out.etaHighMs = Math.round(hi * 1000) }
  }
  const p = Number(obj.percent)
  if (Number.isFinite(p) && p >= 0 && p <= 100) out.percent = Math.round(p)
  return out
}

/**
 * @returns {Promise<{ok:boolean, say?:string, etaLowMs?:number|null, etaHighMs?:number|null, percent?:number|null, usage?:any, error?:string}>}
 */
export async function summarizeWithLlm({ ctx, cfg, session: s, now, localEtaText }) {
  let llm = null
  try { llm = ctx?.get?.('llm') || ctx?.llm || null } catch { llm = null }
  if (!llm || typeof llm.stream !== 'function') return { ok: false, error: 'llm-unavailable' }
  let provider = String(cfg?.aiSummary?.provider || '').trim()
  let model = String(cfg?.aiSummary?.model || '').trim()
  if (!provider || !model) {
    try {
      const sel = ctx?.get?.('agentDefaultModel')?.currentSelection?.()
      if (sel?.provider && sel?.model) { provider = provider || sel.provider; model = model || sel.model }
    } catch {}
  }
  if ((!provider || !model) && s.lastModel) { provider = provider || s.lastModel.provider; model = model || s.lastModel.model }
  if (!provider || !model) { provider = 'deepseek-account'; model = 'deepseek-flash' }

  const prompt = buildDigest(s, now, localEtaText)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 22000)
  let text = ''
  let usage = null
  let finishError = null
  try {
    const options = {
      provider, model, system: SYSTEM_PROMPT, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      temperature: 0.3, maxTokens: 220, reasoningEffort: 'low', signal: controller.signal,
    }
    const stream = llm.stream(options)
    for await (const chunk of stream) {
      if (!chunk) continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'usage' && chunk.usage) usage = chunk.usage
      else if (chunk.type === 'finish') {
        if (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted') finishError = chunk.reason?.failure?.message || chunk.reason?.kind
      }
    }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) }
  } finally {
    clearTimeout(timer)
  }
  if (usage) return finishWithUsage(parseResult(text), usage, finishError)
  if (finishError) return { ok: false, error: finishError }
  return finishWithUsage(parseResult(text), null, null)
}

function finishWithUsage(parsed, usage, finishError) {
  if (!parsed) {
    return { ok: false, error: finishError || 'unparseable', usage }
  }
  // 默认进度模板是「{doing}，已用 {elapsed}。」，把 AI 句子末尾的句号收起来，避免出现「。，」
  if (typeof parsed.say === 'string') parsed.say = parsed.say.replace(/[\s。．.!！?？~～，,；;：:]+$/u, '')
  return { ok: true, ...parsed, usage, error: finishError || undefined }
}

const CHAT_SYSTEM_PROMPT = [
  '你是 DeepSeek Harness 的对话摘要助手。用户点了一下桌宠，想挑一条特定的对话让你用几句话总结它现在/最近在做什么。',
  '根据给出的这条会话片段，用简体中文写一段具体、简洁、诚实的摘要，2–4 句，最多 150 字。',
  '说清楚：用户的目标或当前问题是什么；AI 已经做了什么 / 正在做什么；有没有哪一步卡在等用户（审批、回答），或者已经完成。',
  '只依据材料，不要编造没出现过的完成情况；不要输出 Markdown、标题、列表符号或 JSON，直接给摘要正文。',
].join('\n')

function resolveRoute(ctx, cfg, session) {
  let provider = String(cfg?.aiSummary?.provider || '').trim()
  let model = String(cfg?.aiSummary?.model || '').trim()
  if (!provider || !model) {
    try {
      const sel = ctx?.get?.('agentDefaultModel')?.currentSelection?.()
      if (sel?.provider && sel?.model) { provider = provider || sel.provider; model = model || sel.model }
    } catch {}
  }
  if ((!provider || !model) && session?.lastModel) { provider = provider || session.lastModel.provider; model = model || session.lastModel.model }
  if (!provider || !model) { provider = 'deepseek-account'; model = 'deepseek-flash' }
  return { provider, model }
}

/**
 * 用户点击桌宠后按需总结一条指定对话（不是定时轮播）。独立的小模型调用，不写主会话；
 * 无论成功与否都把 usage 带回去记账，方便设置页与气泡如实展示这次花了多少 token。
 */
export async function summarizeConversation({ ctx, cfg, session: s, digest }) {
  let llm = null
  try { llm = ctx?.get?.('llm') || ctx?.llm || null } catch { llm = null }
  if (!llm || typeof llm.stream !== 'function') return { ok: false, error: '当前没有可用的模型服务' }
  const { provider, model } = resolveRoute(ctx, cfg, s)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 28000)
  let text = ''
  let usage = null
  let finishError = null
  try {
    const stream = llm.stream({
      provider, model, system: CHAT_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [{ type: 'text', text: digest }] }],
      temperature: 0.4, maxTokens: 340, reasoningEffort: 'low', signal: controller.signal,
    })
    for await (const chunk of stream) {
      if (!chunk) continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'usage' && chunk.usage) usage = chunk.usage
      else if (chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) finishError = chunk.reason?.failure?.message || chunk.reason?.kind
    }
  } catch (err) {
    return { ok: false, error: String(err?.message || err), usage }
  } finally {
    clearTimeout(timer)
  }
  const clean = String(text || '').replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '').replace(/^[#>*\-\s]+/gm, '').trim()
  if (!clean) return { ok: false, error: finishError || '模型没有返回内容', usage }
  return { ok: true, text: clean.slice(0, 600), usage, error: finishError || undefined }
}
