// 桌宠配置读取：宿主只读；设置面板（WPF）原子写；宿主按 mtime 热加载。
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_CONFIG, normalizeConfig } from './defaults.js?rev=14'

export class ConfigStore {
  constructor(dir) {
    this.dir = dir
    this.file = path.join(dir, 'config.json')
    this.mtimeMs = -1
    this.value = normalizeConfig(null)
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.existsSync(this.file)) {
      this.value = normalizeConfig(null)
      fs.writeFileSync(this.file, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf8')
      try { this.mtimeMs = fs.statSync(this.file).mtimeMs } catch {}
    }
    this.load(true)
  }

  /** 返回最新配置；文件没变时零开销。 */
  load(force = false) {
    let st
    try { st = fs.statSync(this.file) } catch { return this.value }
    if (!force && st.mtimeMs === this.mtimeMs) return this.value
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      let normalized = normalizeConfig(raw)
      // 就地补全缺失字段，方便设置面板第一次就能读到完整结构。
      if (force || JSON.stringify(raw) !== JSON.stringify(normalized)) {
        try { fs.writeFileSync(this.file, JSON.stringify(normalized, null, 2), 'utf8') } catch {}
        try { st = fs.statSync(this.file) } catch {}
      }
      this.value = normalized
    } catch {
      // 文件正在写入或损坏：保留上一次的有效配置。
    }
    this.mtimeMs = st?.mtimeMs ?? -1
    return this.value
  }

  /** 设置面板把新配置 POST 过来后由宿主落盘：校验、规范化、原子替换，并立刻在内存生效。 */
  save(raw) {
    const normalized = normalizeConfig(raw)
    const tmp = this.file + '.host.tmp'
    fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), 'utf8')
    fs.renameSync(tmp, this.file)
    this.value = normalized
    try { this.mtimeMs = fs.statSync(this.file).mtimeMs } catch {}
    return normalized
  }
}
