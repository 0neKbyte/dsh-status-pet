// 本地时间估算 + 时间文本格式化（零 token，纯函数）

export function percentile(sorted, p) {
  if (!sorted.length) return 0
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

/**
 * 用自己的历史耗时给“还要多久”一个诚实的范围：
 * 优先同一工作目录最近 3 轮以上的完成耗时（p25–p75），否则全局，再否则当前工具的历史耗时。
 */
export function computeLocalEta({ stats, cwd, state, toolName, turnStartedAt, toolStartedAt, now }) {
  if (state !== 'thinking' && state !== 'working') return null
  const turns = Array.isArray(stats?.turns) ? stats.turns : []
  const same = turns.filter((t) => t && t.durMs > 0 && t.cwd === cwd)
  const pool = same.length >= 3 ? same : turns.length >= 3 ? turns : []
  if (pool.length) {
    const vals = pool.map((t) => t.durMs).sort((a, b) => a - b)
    const elapsed = Math.max(0, now - (turnStartedAt || now))
    return finish('history', percentile(vals, 0.25), percentile(vals, 0.75), elapsed, pool.length)
  }
  if (state === 'working' && toolName) {
    const arr = (stats?.tools?.[toolName] || []).filter((d) => d > 0)
    if (arr.length >= 2) {
      const vals = [...arr].sort((a, b) => a - b)
      const elapsed = Math.max(0, now - (toolStartedAt || now))
      return finish('tool', percentile(vals, 0.25), percentile(vals, 0.75), elapsed, arr.length)
    }
  }
  return null
}

function finish(source, p25, p75, elapsed, sampleCount) {
  if (p75 <= elapsed) {
    return { source, lowMs: 0, highMs: 0, overdue: true, sampleCount }
  }
  let high = p75 - elapsed
  if (high < 8000) high = 8000
  let low = Math.max(0, p25 - elapsed)
  if (low > high) low = high
  if (high - low < 5000) low = Math.max(0, high - 5000)
  return { source, lowMs: Math.round(low), highMs: Math.round(high), overdue: false, sampleCount }
}

const roundTo5 = (n) => Math.max(5, Math.round(n / 5) * 5)

/** 把估算区间变成人话；这是估算，不是承诺。 */
export function formatEta(eta) {
  if (!eta) return ''
  if (eta.overdue) return '比平时稍久一点，应该快结束了'
  const lowS = Math.max(0, Math.round(eta.lowMs / 1000))
  const highS = Math.max(1, Math.round(eta.highMs / 1000))
  if (eta.source === 'llm') {
    if (highS < 60) {
      const h = Math.max(10, roundTo5(highS))
      if (lowS < 15) return `预计还要 ${h} 秒左右（AI 估算）`
      return `预计还要 ${Math.min(Math.max(5, roundTo5(lowS)), h)}–${h} 秒（AI 估算）`
    }
    const l = Math.max(1, Math.floor(lowS / 60))
    const h = Math.max(l, Math.ceil(highS / 60))
    return l === h ? `预计还要约 ${h} 分钟（AI 估算）` : `预计还要 ${l}–${h} 分钟（AI 估算）`
  }
  if (highS < 60) {
    const h = Math.max(10, roundTo5(highS))
    if (lowS < 15) return `预计还要 ${h} 秒左右`
    return `预计还要 ${Math.min(Math.max(5, roundTo5(lowS)), h)}–${h} 秒`
  }
  const lowM = Math.max(1, Math.floor(lowS / 60))
  const highM = Math.max(lowM, Math.ceil(highS / 60))
  return highM - lowM <= 0 ? `预计还要约 ${highM} 分钟` : `预计还要 ${lowM}–${highM} 分钟`
}

/** 0:42 / 12:07 这样的紧凑计时。 */
export function formatClock(ms) {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** “2 分 13 秒” / “48 秒”，用在完成播报里。 */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 1000))
  if (total < 60) return `${total} 秒`
  const m = Math.floor(total / 60)
  const s = total % 60
  return s ? `${m} 分 ${s} 秒` : `${m} 分钟`
}
