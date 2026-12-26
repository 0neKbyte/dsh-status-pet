<p align="center">
  <img src="icon.png" width="112" alt="小雾 · 肥鱼状态挂件">
</p>

# 肥鱼状态挂件（dsh-status-pet）

> 一只浮在所有窗口最上层的桌面小鲸鱼“小雾”，替你盯着 DeepSeek Harness：现在在思考、在跑什么工具、是不是卡在等你审批 / 回答、大概还要多久、什么时候该回来看看。

- 插件展示名：**肥鱼状态挂件**
- 包名 / 插件 ID：`dsh-status-pet`
- 当前版本：`v0.2.1`（Windows，DSH Desktop 0.3.0-rc.4 实测）

## 功能

- **透明置顶桌宠**：独立 WPF 进程，盖在浏览器 / 视频 / 普通窗口之上；左键拖动，靠近屏幕边缘自动吸附。
- **六张表情立绘**：原创角色“小雾”的母版与五张差分（静息打盹 / 认真干活 / 等你回应 / 完成 / 出错），按状态自动切换。
- **常驻状态胶囊**：徽章 + 一行状态 + 一行时间，例如「正在执行命令 · npm test」「已用 1:32 · 预计还要 1–2 分钟」。
- **完成后自动收起**：任务完成 / 出错 / 停止后保留提示一段时间（默认 20 秒），随后只留下小雾本人。
- **侧栏启动按钮**：DSH 左侧栏底部的鲸鱼按钮可启动桌宠、查看运行状态或打开她的设置。
- **通知气泡与音效**：审批、提问、完成、出错、定时进度各自可配置气泡与提示音。
- **右键快捷菜单**：打开设置、总结一条对话、重播上一条总结、隐藏到托盘、退出桌宠。
- **按需对话总结**：点一下小雾选择会话，独立小模型读取该会话最近内容生成 2–4 句摘要；不会写入主会话。
- **默认零额外 token**：定时进度由本地事件和文案模板生成；AI 摘要与 LLM ETA 是可选开关，只有手动开启后才会调用模型。
- **本地统计**：按你自己的历史耗时估算 ETA，历史数据只存在本机。

详细规则见 [docs/DETAIL.md](docs/DETAIL.md)。

## 环境要求

- Windows 10 / 11（x64）
- 已安装 DeepSeek Harness Desktop（本版在 `0.3.0-rc.4` 上实测）
- .NET 8 Windows Desktop Runtime（桌宠进程 `runtime/StatusPet.exe` 为框架依赖版；仓库已附带编译好的程序，不需要自己装 .NET SDK 即可使用）

## 安装

1. 克隆或下载本仓库到任意本地目录：

   ```powershell
   git clone https://github.com/0neKbyte/dsh-status-pet.git
   cd dsh-status-pet
   ```

2. 在 DSH Desktop 中打开 **插件（Plugins）→ 添加插件（Add plugin）**，选择刚才的 `dsh-status-pet` 文件夹，按提示启用并重启 / 重载。
3. 启动后，DSH 左侧栏底部会出现带小鲸鱼图标的按钮：点击即可启动桌宠 / 打开设置。
4. 若桌宠没有出现，请确认 `runtime/StatusPet.exe` 存在且 .NET 8 Windows Desktop Runtime 已安装。

> 也可以直接下载 GitHub Releases 中打包好的压缩包解压后，用同样方式在「添加插件」里选择解压目录。

## 使用说明

- **左键按住小雾拖动**：靠近工作区边缘 26px 自动吸附，位置会记住。
- **左键单击小雾**：弹出对话选择面板，选择一条对话即可按需生成总结；面板底部可重播上一条总结（不调用模型、不花 token）。
- **右键小雾**：打开快捷菜单（设置 / 总结 / 重播 / 隐藏到托盘 / 退出）。
- **侧栏按钮**：未运行时显示「启动桌宠」；运行中显示「桌宠运行中」，点击打开设置；隐藏到托盘时显示「桌宠在托盘」。
- **气泡右上角 ×**：关闭当前气泡；审批 / 提问气泡关闭后胶囊仍会显示等待状态。
- **设置面板**：可调整大小、完成后收起时间、吸附、跟踪模式、汇报间隔、ETA、AI 摘要、音效、自定义台词等；改动即时生效并自动保存。

## 数据与隐私

运行时数据都在本机 `~/.dsh/status-pet/`：

| 文件 | 用途 |
| --- | --- |
| `config.json` | 大小、位置、外观、音效、台词等全部设置 |
| `stats.json` | 最近完成耗时、工具耗时与 AI 用量统计（删掉会重新积累） |
| `runtime.json` | Host 本地端口、一次性 token、进程号，仅供本机桌宠进程连接（不进入仓库） |

- Host 只监听 `127.0.0.1`，不会把会话内容上传到外部服务。
- 默认关闭 AI 摘要与 LLM ETA，只用本地模板和统计，不产生额外模型调用。
- 手动开启 AI 摘要或 LLM ETA 后，会使用你在 DSH 中配置的模型服务发送最近少量上下文；每次额外用量会记入 `stats.json` 并可在设置页查看 / 清零。

## 项目结构

```text
dsh-status-pet/
├─ index.js / cordis.patch.yml / package.json   DSH Host 插件入口与 bundle 声明
├─ lib/
│  ├─ runtime.js     事件装配、通知、轮换调度、状态快照、本地 HTTP、拉起/守护桌宠、同源 Web API
│  ├─ tracker.js     每会话状态机
│  ├─ describe.js    工具名中文化 / 参数摘要 / 消息文本提取
│  ├─ estimate.js    本地历史 ETA、时间格式化
│  ├─ summary.js     可选的小模型摘要 / LLM ETA
│  ├─ stats.js       历史耗时与 AI 用量持久化
│  ├─ config.js / defaults.js  配置读取与默认台词
│  └─ client.js      DSH 侧栏启动按钮
├─ overlay/src/      C# WPF：PetWindow、SettingsPanel、SummaryPanel、QuickMenuPanel 等
├─ runtime/          已构建的 StatusPet.exe / dll 与运行素材
├─ assets/           立绘 PNG、提示音 WAV、图标
├─ tests/            Node 测试（状态机、摘要解析、Web 路由冷启动等）
├─ tools/            提示音合成脚本
├─ docs/             详细说明、素材来源记录
└─ locale/           插件中英文展示信息
```

## 开发与测试

```powershell
# Node 测试（11 项核心逻辑 + 3 项 Web 路由回归）
node --test tests/core.test.mjs tests/web-routes.test.mjs

# 重新合成提示音
node tools/make-sounds.mjs

# 由小雾母版立绘重新生成插件图标（需要 Pillow）
python tools/make-icon.py

# 重新编译桌宠（需要 .NET 8 SDK，输出到 runtime/）
dotnet publish overlay/StatusPet.csproj -c Release -o runtime --nologo -v q
```

修改 Host 侧代码后，可在已安装该插件的 DSH 会话中让插件重载，或重启 DSH。`lib` 模块以 `?rev=` 查询参数导入，改动 `runtime.js` 等文件时请同步递增版本号以确保热重载拿到新模块。

## 已知边界

- **仅 Windows**：桌宠是独立 WPF 进程，依赖 .NET 8 Windows Desktop Runtime。
- **估算不是预言**：本地 ETA 来自你自己的历史耗时，LLM ETA 也可能偏差；DSH 不提供真实进度百分比。
- **置顶范围**：普通窗口、浏览器、无边框全屏视频之上可见；独占全屏游戏 / 某些 DRM 播放器由 Windows 合成器限制，可能盖住置顶窗口。
- **审批只观察**：插件只监听审批提醒，不会代替你点击批准；如果别的插件自动通过了审批，不会误报停留。
- **透明窗口呈现**：WPF 分层窗口在开机 / 解锁 / 显示设置变化后可能丢失首帧，内置“呈现看门狗”会自动做 1px 抖动强制重绘自愈。

## 许可证与素材说明

- 本仓库代码与原创素材以 [MIT License](LICENSE) 开源，Copyright (c) 2026 0neKbyte。
- 角色“小雾”的六张立绘为原创设定下由用户账号经第三方图像模型生成，并做了透明边缘清理与对齐等后期；来源、哈希与权利说明见 [docs/ASSET-PROVENANCE.md](docs/ASSET-PROVENANCE.md)，生成提示词见 [docs/ART-PROMPTS.md](docs/ART-PROMPTS.md)。AI 生成内容的版权与可保护性因司法辖区及模型服务条款而异，对外使用或再分发前请自行核对相应条款。
- 提示音由 `tools/make-sounds.mjs` 原创合成，不含第三方采样。
- 插件图标 `icon.png` 由小雾母版立绘 `assets/whale-girl.png` 裁切生成（`tools/make-icon.py`）。
