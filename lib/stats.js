// 本地历史耗时与 AI 用量统计，持久化在 ~/.dsh/status-pet/stats.json
import fs from 'node:fs'
import path from 'node:path'

const MAX_TURNS = 400
const MAX_PER_TOOL = 100
const MAX_TOOLS = 80

function empty() {
  return { version: 1, turns: [], tools: {}, ai: { calls: 0, inputTokens: 0, outputTokens: 0 } }
}

export class StatsStore {
  constructor(dir) {
    this.dir = dir
    this.file = path.join(dir, 'stats.json')
    this.data = empty()
    this.load()
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      const d = empty()
      if (Array.isArray(raw?.turns)) {
        d.turns = raw.turns
          .filter((t) => t && Number.isFinite(t.durMs) && t.durMs > 0)
          .slice(-MAX_TURNS)
          .map((t) => ({ durMs: Math.round(t.durMs), cwd: String(t.cwd || ''), preset: String(t.preset || ''), at: Number(t.at) || 0 }))
      }
      if (raw?.tools && typeof raw.tools === 'object') {
        for (const [name, arr] of Object.entries(raw.tools)) {
          if (!Array.isArray(arr)) continue
          const clean = arr.filter((n) => Number.isFinite(n) && n > 0).slice(-MAX_PER_TOOL).map((n) => Math.round(n))
          if (clean.length) d.tools[name] = clean
        }
      }
      const ai = raw?.ai || {}
      d.ai.calls = Math.max(0, Number(ai.calls) || 0)
      d.ai.inputTokens = Math.max(0, Number(ai.inputTokens) || 0)
      d.ai.outputTokens = Math.max(0, Number(ai.outputTokens) || 0)
      this.data = d
    } catch {
      this.data = empty()
    }
  }

  save() {
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      const tmp = this.file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8')
      fs.renameSync(tmp, this.file)
    } catch {}
  }

  addTurn({ durMs, cwd, preset, at }) {
    if (!Number.isFinite(durMs) || durMs < 300) return
    this.data.turns.push({ durMs: Math.round(durMs), cwd: String(cwd || ''), preset: String(preset || ''), at: at || Date.now() })
    if (this.data.turns.length > MAX_TURNS) this.data.turns.splice(0, this.data.turns.length - MAX_TURNS)
    this.save()
  }

  addTool(name, durMs) {
    if (!name || !Number.isFinite(durMs) || durMs < 0) return
    let arr = this.data.tools[name]
    if (!arr) {
      const keys = Object.keys(this.data.tools)
      if (keys.length >= MAX_TOOLS) delete this.data.tools[keys[0]]
      arr = this.data.tools[name] = []
    }
    arr.push(Math.round(durMs))
    if (arr.length > MAX_PER_TOOL) arr.shift()
    this.save()
  }

  addAiUsage(usage) {
    this.data.ai.calls += 1
    this.data.ai.inputTokens += Math.max(0, Number(usage?.inputTokens) || 0)
    this.data.ai.outputTokens += Math.max(0, Number(usage?.outputTokens) || 0)
    this.save()
  }
}
