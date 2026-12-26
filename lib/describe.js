// 把 DSH 事件里原始的工具名 / 参数 / 消息，翻译成桌宠气泡里能一眼看懂的短句。

const TOOL_LABELS = {
  bash: '执行命令', shell: '执行命令', pwsh: '执行命令', powershell: '执行命令', run_command: '执行命令', exec: '执行命令',
  read: '读文件', read_file: '读文件', Read: '读文件', view_file: '读文件', read_image: '看图', view_image: '看图',
  write: '写文件', write_file: '写文件', Write: '写文件',
  edit: '改文件', edit_file: '改文件', Edit: '改文件', multi_edit: '改文件', apply_patch: '改文件',
  grep: '搜内容', Grep: '搜内容', search: '搜内容', ripgrep: '搜内容',
  glob: '找文件', Glob: '找文件', find_files: '找文件', ls: '看目录', list_dir: '看目录',
  web_search: '搜网页', web_fetch: '读网页', fetch: '读网页',
  todo_write: '更新待办', read_plan: '查看计划', update_plan: '更新计划',
  ask_user_question: '向你提问', skill: '查看技能', load_skill: '查看技能',
  subagent: '派子任务', subagent_fork: '派子任务', workflow: '跑工作流',
  render_text: '给你看说明', render_ui: '给你看界面', render_canvas: '给你画界面', render_scene: '给你展示场景',
  render_video: '生成视频', render_mechanism: '画机构图', preview_video: '预览视频', inspect_video: '看视频', process_video: '剪视频',
  present: '交付文件', inspect_ui: '检查界面', validate_ui: '检查界面', inspect_ui_document: '检查界面',
  create_goal: '设定目标', update_goal: '更新目标', get_goal: '查看目标',
  schedule_create: '设置定时任务', schedule_edit: '修改定时任务', schedule_list: '看定时任务',
  task_board_create: '建任务卡片', task_board_update: '改任务卡片', task_board_list: '看任务看板',
  cordis_inspect: '查看 DSH 内部接口', plugin_manager: '管理插件', plugin_market: '逛插件市场',
  synthesize_voice: '合成语音', write: '写文件',
}

const PREFIX_LABELS = [
  ['mcp__aseprite__', '画像素图'], ['mcp__', '用扩展工具 '], ['pixel_', '画像素图'],
  ['cua_', '操作电脑'], ['computer_', '操作电脑'], ['task_board_', '整理任务看板'],
  ['schedule_', '管理定时任务'], ['render_', '给你做界面'], ['inspect_', '检查东西'], ['web_', '上网查资料'],
]

export function toolLabel(name) {
  const n = String(name || '').trim()
  if (!n) return '处理中'
  if (TOOL_LABELS[n]) return TOOL_LABELS[n]
  for (const [prefix, label] of PREFIX_LABELS) {
    if (n.startsWith(prefix)) return prefix === 'mcp__' ? `${label}${n.slice(prefix.length).split('__')[0]}` : label
  }
  return `使用 ${n.length > 18 ? n.slice(0, 16) + '…' : n}`
}

/** 从工具参数里挑一个最像“在干嘛”的片段，压成一行短文本。 */
export function summarizeArgs(rawArgs, name = '') {
  let obj = rawArgs
  if (typeof rawArgs === 'string') {
    const s = rawArgs.trim()
    if (!s) return ''
    try { obj = JSON.parse(s) } catch { return cleanLine(s, 42) }
  }
  if (!obj || typeof obj !== 'object') return ''
  if (String(name).includes('apply_patch') && typeof obj.input === 'string') {
    const m = obj.input.match(/\*\*\* (?:Update|Add|Delete) File: ([^\n]+)/)
    if (m) return cleanLine(m[1].split(/[\\/]/).pop(), 42)
  }
  const pick = (keys) => {
    for (const k of keys) {
      const v = obj[k]
      if (typeof v === 'string' && v.trim()) return v
    }
    return ''
  }
  const cmd = pick(['command', 'cmd', 'script', 'code'])
  if (cmd) return cleanLine(cmd, 42)
  const file = pick(['file_path', 'filePath', 'path', 'target_file', 'filename'])
  if (file) return cleanLine(String(file).split(/[\\/]/).filter(Boolean).pop() || file, 42)
  const q = pick(['query', 'q', 'pattern', 'url', 'prompt', 'description', 'title', 'intent', 'name'])
  if (q) {
    let text = q
    if (/^https?:\/\//i.test(text)) text = text.replace(/^https?:\/\//i, '')
    return cleanLine(text, 42)
  }
  for (const v of Object.values(obj)) {
    if (typeof v === 'string' && v.trim()) return cleanLine(v, 42)
  }
  return ''
}

export function cleanLine(text, max = 60) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  return s.slice(0, Math.max(1, max - 1)) + '…'
}

/** 消息 content 可能是字符串，也可能是 block 数组。 */
export function extractText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const b of content) {
    if (typeof b === 'string') parts.push(b)
    else if (b && typeof b === 'object' && (b.type === 'text' || b.type === 'input_text' || b.type === 'output_text') && typeof b.text === 'string') parts.push(b.text)
  }
  return parts.join('\n').trim()
}

export function errorText(err) {
  if (!err) return ''
  if (typeof err === 'string') return cleanLine(err, 80)
  if (typeof err === 'object') {
    const m = err.message || err.reason || err.code || err.name
    if (typeof m === 'string' && m.trim()) return cleanLine(m, 80)
  }
  try { return cleanLine(JSON.stringify(err), 80) } catch { return '未知错误' }
}

export function makeTitle(text, fallback = '') {
  const s = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s) return fallback
  return s.length > 22 ? s.slice(0, 21) + '…' : s
}
