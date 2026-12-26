// 合成 5 个短、干、紧的现代提示音（44.1kHz 立体声 16-bit WAV）。
// 方向：20s 的极简清爽感——短促的 FM「叮」、紧的软鼓点与圆润气泡音；电吉他音色因偏刺耳已移除。
// 不要长混响、不要暖垫、不要琶音；所有声音 0.3–0.65 秒内说完，不空洞。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sounds')
fs.mkdirSync(OUT, { recursive: true })
const RATE = 44100
const TAU = Math.PI * 2

class Canvas {
  constructor(dur) {
    this.n = Math.ceil(dur * RATE)
    this.L = new Float32Array(this.n)
    this.R = new Float32Array(this.n)
  }
}

function gains(pan = 0) {
  const p = (Math.max(-1, Math.min(1, pan)) + 1) * Math.PI / 4
  return [Math.cos(p), Math.sin(p)]
}

/** 干脆的现代「叮」：FM 泛音瞬态快速衰减，只留一小截亮尾巴。 */
function ding(c, { f, start = 0, dur = 0.34, amp = 0.5, pan = 0, decay = 14, bright = 1 }) {
  const from = Math.round(start * RATE), n = Math.min(Math.round(dur * RATE), c.n - from)
  if (n <= 0) return
  const [gl, gr] = gains(pan)
  const det = 1.0012
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    const env = (1 - Math.exp(-t / 0.0012)) * Math.exp(-t * decay)
    const index = 1.65 * bright * Math.exp(-t * decay * 2.6)
    const sl = Math.sin(TAU * f * t + index * Math.sin(TAU * f * 2.01 * t)) + 0.20 * Math.sin(TAU * f * 1.5 * t) * Math.exp(-t * decay * 1.4)
    const sr = Math.sin(TAU * f * det * t + index * Math.sin(TAU * f * det * 2.0 * t)) + 0.20 * Math.sin(TAU * f * det * 1.5 * t) * Math.exp(-t * decay * 1.4)
    const v = env * amp * 0.52
    c.L[from + i] += sl * v * gl * 1.41
    c.R[from + i] += sr * v * gr * 1.41
  }
}

/** 圆润的短气泡 / 电子短音：快速上扬或平直，干净利落。 */
function pop(c, { f, start = 0, dur = 0.2, amp = 0.5, pan = 0, glide = 0.16, decay = 20, drive = 0.0 }) {
  const from = Math.round(start * RATE), n = Math.min(Math.round(dur * RATE), c.n - from)
  if (n <= 0) return
  const [gl, gr] = gains(pan)
  let phase = 0
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    const inst = f * (1 - glide * Math.exp(-t * 62))
    phase += TAU * inst / RATE
    const env = (1 - Math.exp(-t / 0.0022)) * Math.exp(-t * decay)
    let s = Math.sin(phase) + 0.22 * Math.sin(phase * 2) * Math.exp(-t * decay * 1.6)
    if (drive > 0) s = Math.tanh(s * (1 + drive * 2.2)) / Math.tanh(1 + drive * 2.2)
    const v = s * env * amp * 0.58
    c.L[from + i] += v * gl * 1.414
    c.R[from + i] += v * gr * 1.414
  }
}

/** 紧的软底鼓 / 鼓点：音高快速下坠 + 极短敲击瞬态，给提示音一点“落地感”。 */
function kick(c, { start = 0, dur = 0.2, amp = 0.5, fStart = 150, fEnd = 52, decay = 16, pan = 0, click = 0.10 }) {
  const from = Math.round(start * RATE), n = Math.min(Math.round(dur * RATE), c.n - from)
  if (n <= 0) return
  const [gl, gr] = gains(pan)
  let phase = 0
  let seed = 77
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    const inst = fEnd + (fStart - fEnd) * Math.exp(-t * 38)
    phase += TAU * inst / RATE
    const env = (1 - Math.exp(-t / 0.0015)) * Math.exp(-t * decay)
    seed = (seed * 1664525 + 1013904223) >>> 0
    const noise = (seed / 2147483648 - 1) * Math.exp(-t * 260) * click
    const v = (Math.sin(phase) * env + noise) * amp * 0.72
    c.L[from + i] += v * gl * 1.414
    c.R[from + i] += v * gr * 1.414
  }
}

function render(name, dur, peakTarget, build) {
  const c = new Canvas(dur)
  build(c)
  let peak = 0
  for (let i = 0; i < c.n; i++) peak = Math.max(peak, Math.abs(c.L[i]), Math.abs(c.R[i]))
  const drive = peak > 0 ? peakTarget / peak : 1
  const data = Buffer.alloc(c.n * 4)
  const fadeIn = Math.round(RATE * 0.0015), fadeOut = Math.round(RATE * 0.02)
  for (let i = 0; i < c.n; i++) {
    let fade = 1
    if (i < fadeIn) fade = i / fadeIn
    if (i > c.n - fadeOut) fade = Math.min(fade, (c.n - i) / fadeOut)
    // 轻微软限幅保持力度但不刺耳
    const l = Math.tanh(c.L[i] * drive * 1.08) * fade
    const r = Math.tanh(c.R[i] * drive * 1.08) * fade
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(l * 32767))), i * 4)
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(r * 32767))), i * 4 + 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8)
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22)
  header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 4, 28); header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34)
  header.write('data', 36); header.writeUInt32LE(data.length, 40)
  fs.writeFileSync(path.join(OUT, `${name}.wav`), Buffer.concat([header, data]))
  console.log(`${name}.wav  ${dur.toFixed(2)}s  stereo  peak=${peakTarget}`)
}

// 1) 定时进度：极简一声清亮「叮」，底下一点软气泡托住，不抢戏
render('progress', 0.30, 0.52, (c) => {
  pop(c, { f: 783.99, start: 0, dur: 0.10, amp: 0.18, glide: 0, decay: 30, pan: 0 })
  ding(c, { f: 1567.98, start: 0, dur: 0.28, amp: 0.64, decay: 17, bright: 0.82, pan: -0.08 })
})

// 2) 等你审批：短促「咚—叮叮！」。一记软底鼓 + 两声清脆高音叮，0.62 秒内抓耳；不再用电吉他，避免刺耳
render('approval', 0.62, 0.82, (c) => {
  kick(c, { start: 0, dur: 0.20, amp: 0.54, fStart: 148, fEnd: 54, decay: 17, click: 0.11 })
  pop(c, { f: 392.00, start: 0.005, dur: 0.16, amp: 0.24, glide: 0, decay: 22, pan: 0 })
  ding(c, { f: 1567.98, start: 0.086, dur: 0.40, amp: 0.74, decay: 13.5, bright: 1.05, pan: -0.06 })
  ding(c, { f: 2349.32, start: 0.104, dur: 0.32, amp: 0.24, decay: 19, bright: 0.8, pan: 0.18 })
})

// 3) 向你提问：两个圆润的电子气泡音上行，像“啵—叮？”，干净短小
render('question', 0.36, 0.64, (c) => {
  pop(c, { f: 880.00, start: 0, dur: 0.14, amp: 0.56, glide: 0.20, decay: 23, pan: -0.12 })
  pop(c, { f: 1174.66, start: 0.085, dur: 0.24, amp: 0.64, glide: 0.16, decay: 17, pan: 0.14 })
  ding(c, { f: 2349.32, start: 0.095, dur: 0.2, amp: 0.14, decay: 24, bright: 0.55, pan: 0.16 })
})

// 4) 完成：紧的底鼓「咚」接两个清亮上行叮，短促有满足感，不拖尾、不刺耳
render('done', 0.62, 0.84, (c) => {
  kick(c, { start: 0, dur: 0.2, amp: 0.52, fStart: 158, fEnd: 52, decay: 17, click: 0.12 })
  pop(c, { f: 523.25, start: 0.006, dur: 0.16, amp: 0.26, glide: 0, decay: 23, pan: 0 })
  ding(c, { f: 1318.51, start: 0.072, dur: 0.42, amp: 0.64, decay: 12.5, bright: 1.0, pan: -0.08 })
  ding(c, { f: 1567.98, start: 0.138, dur: 0.42, amp: 0.58, decay: 12, bright: 1.0, pan: 0.12 })
})

// 5) 出错：两下低软鼓点（第二下更低）+ 两个下行圆润短音「嘟—嘟」，明显但不刺耳
render('error', 0.44, 0.74, (c) => {
  kick(c, { start: 0, dur: 0.22, amp: 0.56, fStart: 122, fEnd: 54, decay: 15, click: 0.08 })
  kick(c, { start: 0.118, dur: 0.20, amp: 0.32, fStart: 98, fEnd: 46, decay: 17, click: 0.05 })
  pop(c, { f: 329.63, start: 0.032, dur: 0.14, amp: 0.34, glide: 0.04, decay: 24, drive: 0.22, pan: -0.10 })
  pop(c, { f: 261.63, start: 0.132, dur: 0.24, amp: 0.44, glide: 0.04, decay: 19, drive: 0.22, pan: 0.12 })
})
