# 小鲸鱼进度桌宠

切出去看视频或看手机时，让一只常驻桌面最上层的小鲸鱼娘告诉你：DeepSeek Harness 现在在干什么、大概还要多久、是不是卡在等你审批或回答。

## 它怎么工作

- **宿主半部**（`index.js` + `lib/`）运行在 DSH 的 Host 进程里，只观察事件：会话事件、助手流、Agent 状态、审批与提问瀑布流。它不修改提示词、不干预工具调用、不向主对话注入任何消息。
- **桌宠半部**（`runtime/StatusPet.exe`，WPF）是一个独立的透明置顶窗口，由宿主自动拉起并守护。它只通过 `127.0.0.1` 上带一次性令牌的本地 HTTP 接口读取状态，不连接外网。DSH 退出后它会自行退出；插件停用时也会在几秒内退出。
- 状态源与设置都放在 `~/.dsh/status-pet/`（`runtime.json`、`config.json`、`stats.json`）。

## 状态与提醒

| 状态 | 徽章 | 说明 |
| --- | --- | --- |
| 思考中 | 想 | 模型正在推理或生成回复；正在输出文字时胶囊显示“正在写回复” |
| 执行工具中 | 干 | 显示工具的中文动作与参数摘要，如“正在改文件 · battle_scene.gd” |
| 等你审批 | 审（橙色、脉冲） | 只对真正需要你点批准的请求提醒；自动通过的请求不会误报。气泡会一直留到审批结束 |
| 向你提问 | ?（紫色、脉冲） | 模型用提问工具问你时；气泡留到你回答或超时 |
| 完成 / 出错 / 停止 | ✓ / ! / 停 | 一轮结束后的结果，完成与出错默认带提示音和气泡 |

默认“安静陪跑”：思考和执行时只安静地更新徽章与胶囊；需要审批、提问、完成、出错才有明显音效和气泡。每个事件的气泡与音效都可以在设置里单独开关，也可调节总音量和试听。

## 三种跟踪模式

- **轮换（默认）**：所有真正在跑的会话都会被定时汇报。若间隔为 N 分钟、同时有 k 个进行中的会话，则约每 N/k 分钟轮到下一个，每个会话仍每 N 分钟汇报一次。例：N=3、k=3 → 第 1 分钟 1 号、第 2 分钟 2 号、第 3 分钟 3 号、第 4 分钟又回到 1 号。卡在等审批 / 回答的会话不会插入进度播报。
- **固定**：只显示并汇报设置里选中的那一条会话。
- **平铺**：鲸鱼上方常驻叠放每个会话的状态卡片（最多 7 条），不再额外弹定时进度气泡；紧急提醒仍会出现。

## Token 消耗说明

- **默认路径零额外 token**：状态、历史耗时统计、定时进度播报全部在本地由事件拼出，不调用模型。
- **AI 进度摘要（默认关闭）**：开启后，每次定时汇报会额外调用一次小模型（默认沿用当前默认模型，可用配置文件里的 `aiSummary.provider/model` 指定），仅发送事件摘要（当前动作、最近工具、最近回复片段），要求输出一句不超过 48 字的进展和可选的剩余时间 / 完成度。它不写入主会话、不打断 Agent，但消耗账号额度。调用失败、超时或无可用模型时自动退回本地文案。
- **LLM 估算（ETA 选项之一）**：同样通过上述小调用获得，即使 AI 摘要关闭、只要 ETA 选了 LLM 也会调用；两者同时开启时共用一次。设置页会显示桌宠自身累计的调用次数与输入 / 输出 token（来自 DSH 的 usage 事件）。
- **实测（2026-12-19，本机一次真实调用）**：输入 850 tokens / 输出 140 tokens；摘要包含最近约 10 条工具调用，因此随任务长度浮动。默认本地模式下 `aiUsage.calls` 保持 0。
- **按需总结（点鲸鱼娘 → 选一条 → 总结这条）**：独立于定时摘要，只有你点选才调用；读取该会话最近的用户消息、助手回复、工具摘要，输出 2–4 句中文摘要。实测活跃会话两次：1360/234 与 1371/198 tokens（输入/输出）；结果气泡会附本次用量。设置页 AI 计数在测试后清零。

## “还要多久”的诚实边界

- **关闭**：只显示已用时。
- **本地历史估算（默认）**：记录你每轮完成耗时（优先同一工作目录，至少 3 轮；否则全部历史）与每个工具的耗时（至少 2 次），用四分位区间给出大概范围，如“预计还要 1–2 分钟”。超出历史 75 分位时只提示“比平时稍久一点，应该快结束了”。数据不足时只显示已用时。它只是参考，不是对模型行为的预测保证。
- **LLM 估算**：由小模型看摘要后给出剩余秒数区间，会额外消耗 token，数字同样不一定准，界面会标注“（AI 估算）”。

## 设置

右键桌宠（或托盘图标 → 设置…）打开设置窗口，改动即时生效并自动保存：

- 外观：大小 72–240px、拖动松手吸附屏幕边缘（26px）、回到右下角。
- 跟踪与汇报：轮换 / 固定 / 平铺、固定会话下拉、每会话汇报间隔 1–30 分钟。
- 时间估算与 AI：ETA 三档、AI 摘要开关、额外 token 用量。
- 提醒与音效：总开关、音量 0–100%、五种事件各自的气泡 / 音效开关与试听。
- 自定义台词：审批、提问、完成、出错、进度汇报五种模板，支持变量，可一键恢复默认。

托盘图标左键双击或菜单可显示 / 隐藏桌宠；托盘菜单“退出桌宠”会在本次 DSH 运行期间不再自动出现，下次启动 DSH 会恢复。

## 交互方式（v0.2）

- **右键鲸鱼娘 / 托盘设置**：内嵌的 `SettingsPanel` 就在鲸鱼娘头顶展开，与桌宠同一透明置顶窗口；点空白处（窗口失去焦点）、按「收起」或再右键一次关闭。不会再出现独立居中的设置窗口。
- **调大小**：滑杆 72–240px；`ApplyUiScale()` 用 `size/132` 同时缩放立绘、徽章、常驻胶囊的字号/内边距/圆点/圆角/最大宽度、气泡文字与平铺卡片。字号下限 9px（顶部状态）/8.5px（底部时间），避免小到看不清。
- **左键点一下鲸鱼娘**：`OnDragStart` 通过按下/松开时的鼠标位移判断是点击（≤5px）还是拖动；点击弹出 `SummaryPanel` 对话列表，拖动则照常移动并吸附。选中「总结这条」后会 POST 本地 `/summary`，先显示“正在翻记录”，Host 用小模型总结后以 `summary` 通知回到气泡。
- **提示音 v0.2**：`tools/make-sounds.mjs` 改为 44.1kHz 立体声合成：FM 电钢、非整数泛音玻璃钟琴、木琴拨弦、合唱垫底、并行阻尼梳状+全通混响；软起音、无蜂鸣方波，无削波。

## 交互修订（v0.2 后续）

- **设置面板也跟随 UI 大小，但延迟到松手后**：`SettingsPanel` 外层 `Border` 使用 `LayoutTransform = ScaleTransform`，比例 `PetWindow.PanelScaleFor(size) = clamp(size/132, 0.80, 1.15)`。`sizeSlider.ValueChanged` 只调用 `pet.ApplyConfigFromSettings(Clone(draft), false)`（实时缩放鲸鱼娘、胶囊、气泡文字，不动设置面板）；`Thumb.DragCompleted` 再调用 `ApplyConfigFromSettings(..., true)` 让面板整体缩放。键盘 / 点轨道改值走 280ms 防抖计时器，同样在操作停下后才缩放面板。
- **配置保存链路**：`ApiClient.SaveConfig` 不再直接写磁盘，而是把最新配置放入只保留最后一份的串行后台队列，经 `POST /config` 交给 Host；Host `ConfigStore.save()` 用 `normalizeConfig` 校验后写临时文件并 `rename`，同时更新内存配置与 mtime。滑动时高频变更只保留最终值。
- **气泡关闭 ×**：`bubbleClose` 在 `bubbleBorder` 内的右侧列、顶部对齐；点击调用 `DismissCurrentBubble()`（结束当前气泡并按队列显示下一条）。关闭审批 / 提问气泡只表示“我知道了”，胶囊与状态仍继续显示等待。
- **重播上一条总结**：Host 在成功生成按需摘要后把 `{seq, sessionId, title, text, createdAt}` 记到 `lastSummary` 并随 `/state` 快照下发；桌宠缓存为 `lastSummaryBubble`。`SummaryPanel` 底部提供「重播上一条总结」按钮（无历史时灰显），点击调用 `PetWindow.ReplayLastSummary()`，用 `summary` 类型重新入队当前气泡，播放轻提示音但不发任何模型请求。

## 第四轮修订

- **音效脚本**（`tools/make-sounds.mjs`）：删除混响、合唱垫与长衰减，只保留四类短音色：`ding`（FM 快衰减叮声）、`pop`（圆润上滑短电子音）、`guitar`（Karplus-Strong 拨弦 + tanh 轻过载，短 dur 出声即闷音「嚓」）、`kick`（下坠音高软底鼓 + 极短瞬态）。5 个文件总长都 ≤0.62s，渲染后仅做峰值归一与软限幅，不再加空间尾音。
- **启动按钮**：Host 可选获取 `webServer`，直接 `webServer.register({kind:'exact', path:'/status-pet/api/*'})` 注册 GET `/status`、POST `/start`、POST `/open-settings`，自带同源 Origin / cross-site 检查。客户端 `lib/client.js` 走 `window.__ModuleLoader__.load({id:'dsh-status-pet', factory})`，通过 `ctx.slots.inject('sidebar.footer.action', ...)` 注册 order 40 的 React 组件；组件每 1.8 秒同源 fetch `/status-pet/api/status`，按 running/hidden 渲染鲸鱼图标（蓝=运行、灰=停止，右下角绿/灰状态点）与标签（启动桌宠 / 桌宠运行中 / 桌宠在托盘）。点击时停止态 POST `/start`，运行态 POST `/open-settings`。
- **启停控制**：Host `startOverlayForUser(type)`：`userQuit=false`、`configStore.save({...enabled:true, ui:{...hidden:false}})`；若已有存活 overlay 则设置 `overlayCommand={seq:Date.now(), type}` 随 `/state` 快照下发；否则清掉旧 pid 并 `ensureOverlay()`。桌宠 `OnSnapshot` 比较 `Command.Seq > lastCommandSeq` 执行 `show` 或 `open-settings`（后者会显示窗口并打开设置面板）。右键菜单的退出仍由桌宠本地 `ExitPetAsync()` POST `/exit` 后退出进程，Host `userQuit=true` 后不会自动重生。
- **清晰度**：缩放设置面板的 `frame` 上显式设置 `TextOptions.TextFormattingMode=Ideal` 与 `TextRenderingMode=Grayscale`，抵消 `PetWindow` 继承下来的 `Display` 在 LayoutTransform 下先栅格化再缩放造成的模糊。

> 注：上述 LayoutTransform 方案后续已被第五轮的原生尺寸重建整体替换（见下文“清晰度根治”）；第六轮把鲸鱼娘换成原创“小雾”母版，因鲸尾在右下，状态徽章对齐改为左下。

## 第五轮修订

- **去掉电吉他**：`make-sounds.mjs` 删除 `guitar()`（Karplus-Strong + 过载）及所有调用；`approval`/`done` 用轻软底鼓 `kick` + 短 `pop` + 清脆 `ding`，`error` 用两记递减低鼓 + 下行 `pop`。仍为 44.1kHz 立体声、短干无混响。
- **清晰度根治**：重写 `SettingsPanel`，移除 `LayoutTransform`。新增按 `uiScale` 计算的 `Px()`（整数像素）与 `F()`（0.5pt 取整字号）；`BuildContent` 及卡片、按钮、滑杆、标签页、输入框全部用原生尺寸重建。`SetPanelScale(scale)` 若比例变化则通过 Dispatcher 排队 `RebuildNow()`：保存当前标签页索引，替换 `Content`，重新绑定标题/用量/轮换提示；因此拖动中不重建、松手后换成一份原生清晰的新面板。`TextFormattingMode=Display` 在原生布局下渲染小字最锐利。
- **乱码修复**：`readJsonBody` 现在收集 `Buffer` 片段并 `Buffer.concat(...).toString('utf8')`；`config.json` 的五条 `texts` 已恢复成默认中文模板。`ApiClient.SaveConfig` 一直使用 UTF-8 的 `StringContent`，经 UI 实测保存后中文保持完整。

## 第七轮：静息态与可选静息立绘

- `PetWindow` 新增 `isResting`、`baseImage`、`restImage`；`LoadBitmap("whale-girl-rest.png")` 存在则加载，否则回退母版。csproj 用 `Condition="Exists('..\assets\whale-girl-rest.png')"` 条件复制。
- `ShowRest()` 隐藏 `badgeBorder` / `pillBorder` / `tiledPanel` 并把图换为静息立绘；`LeaveRest()` 恢复。`UpdateView()` 按 `cfg.Ui.RestAfterSec`（默认20s）判断终端会话停留是否到期；平铺过滤卡片，轮换在聚光灯过期时优先切到其他活跃会话，否则静息。`Initialize()` 先进入静息，避免启动空徽章空文字框。
- 表情差分 / 静息专属立绘的生成提示词见 [ART-PROMPTS.md](ART-PROMPTS.md)。

## 第八轮：表情差分接入

- 新增五张 1024×1024 RGBA：`whale-girl-rest/work/wait/done/error.png`，`PetWindow.LoadBitmap` 分别载入，缺失时回退 `baseImage`。`SpriteForState(state)` 决定当前表情；`SetBadge` 在非静息态切换 `petImage.Source`，`ShowRest()` 用 rest 图。
- 状态映射：`thinking|working → work`、`waiting_approval|waiting_question → wait`、`done → done`、`error → error`、`stopped|idle|离线 → base`、`rest → rest`。平铺模式的主表情优先级改为：等待审批 > 等待回答 > 进行中 > 出错 > 刚完成。
- 抠图：`wait`/`done` 原图为不透明 RGB，背景约为 (241,243,248)/(242,244,250)。用颜色距离≤16 的边界连通域作为背景，向外 2px 作为未知带；把确定前景色向未知带传播，按 `p = B + α(F−B)` 投影求 α，保留抗锯齿；内部白色衣物/高光不与边界连通，保持不透明。`rest/work/error` 已带 RGBA，与母版相同做低 alpha 清洗和 alpha 归一。全部经统一画布变换对齐后分别保存。

## 素材与限制

- 鲸鱼娘立绘现为原创角色“小雾”的母版：2026-12-19 由用户通过中转站 GPT 按原创设定生成，人工挑选第二张（雾蓝蓬松短发、贝雷帽海浪纹、胸口小鲸鱼）后清理低 alpha 边缘、规范化到 1024×1024 RGBA 并居中留白；已完全替换原先自 `dsh-whale-widget` 的占位图。素材记录见 [ASSET-PROVENANCE.md](ASSET-PROVENANCE.md)。提示音为本插件脚本原创合成；`icon.svg` 为原创，`pet.ico` 由新立绘生成。
- 透明置顶窗口可盖住普通窗口、浏览器及无边框全屏视频；独占全屏游戏或某些 DRM 播放器可能会盖住所有置顶窗口，这是 Windows 的限制。
- 需要本机有 .NET 8 Windows Desktop 运行时（DSH 所在机器通常已有；运行 `dotnet --list-runtimes` 可查）。仅在 Windows 上可用。
- 桌宠必须与 DSH 同时运行；DSH 完全退出时任务本身也停止了。
- 桌宠与 Host 之间约 15 秒连不上（例如插件被停用、DSH 退出）会自行退场，不会留下孤儿窗口；Host 热重载的一两秒断连不受影响。
- 本地估算从插件启用后开始积累数据，不回溯安装前的历史。
