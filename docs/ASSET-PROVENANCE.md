# 素材来源记录（ASSET PROVENANCE）

## 角色立绘 `assets/whale-girl.png`

- **角色名**：小雾（原创鲸鱼娘）。
- **生成日期**：2026-12-19。
- **生成方式**：用户通过中转站 GPT 图像生成，依据本会话中的原创角色提示词（蓝白慵懒系 v2：雾蓝蓬松短发、深海军蓝贝雷帽与白色海浪纹、半睁蓝瞳、水手领外套、胸口浅蓝小鲸鱼、右下角圆润鲸尾）。
- **选用母版**：当轮两张候选中用户确认上线的第二张，原始附件 SHA-256：`35e2192e07571d56c4f733f5cd42d16024157742228d3ce2490788981e400d29`（源文件 1254×1254，已在模型侧带透明通道）。
- **人工后期**：清除低于 4/255 的极低 alpha 杂点、把 ≥246/255 的不透明主体归一为 255、保留真正抗锯齿边缘；按 alpha 边界居中裁切并四周留白，再以预乘 alpha + Lanczos 缩到 **1024×1024 RGBA PNG**。成品 SHA-256：`38f10698e32d7369bddea82b563b260da2fa07d7d2e941575658db6796be7169`。
- **与旧图关系**：不再包含 `dsh-whale-widget` / ZipZipPipe“大肥鱼”的旧 `DSniang1.png` 像素；旧占位图已从本插件 `assets/` 与 `runtime/` 移除。新角色仅保留“蓝白冷调、鲸鱼、慵懒半睁眼”等通用气质，具体发型、帽饰、服装、配色与轮廓重新设计。
- **权利说明**：角色与图像为本项目原创设定下由用户账号经第三方模型生成；AI 生成内容的版权与可保护性因司法辖区及所用模型服务条款而异。本文件仅作来源留痕，不构成法律意见；对外发布或商业使用前请核对服务条款，必要时以人工重绘或委托画师并签署授权。

## 表情差分 / 静息立绘（2026-12-19 同批次）

五张均由用户使用同一母版作为参考图、按 `docs/ART-PROMPTS.md` 的顺序经中转站 GPT 生成；与母版同一角色“小雾”，仅眼睛/嘴部或姿态变化。

| 成品文件 | 用途 | 源图 SHA-256（用户上传附件） | 成品 SHA-256（1024×1024 RGBA） | 后期 |
| --- | --- | --- | --- | --- |
| `whale-girl-rest.png` | 静息 / 任务结束停留后只显示她 | `a9b6c6cbae1ef7866d85ca810ae79b6f93b874bb46cfe5c2ad693815863f696b` | `5150ad6aff8dff7260f39ac84f8095bf12e2ad2b6dcc403874c5e56a6cb2d813` | 源图 RGBA；低 alpha 杂点清零、主体归一、按母版同一画布变换缩放 |
| `whale-girl-work.png` | 思考中 / 执行工具 | `2192545293d144ad06d7faffecfe75a490c61f6db9c5bd8ee36ad69c266b4ce3` | `81825c6514577d181c22e0e606362564f9d952e6cd7588b03319ef8df4099809` | 同上 |
| `whale-girl-wait.png` | 等你审批 / 向你提问 | `cfd9aeba90a38c9828ac56d2bb08e0a67f2de03bec79be1be644815182c4e506` | `d7861e3091f9dc7f85d9af03b865a453ae2958c5a884eee274437f24d2c22661` | 源图 RGB 浅蓝灰白不透明底；边界洪泛 + 2px 前景色传播 + 投影 alpha 抠图；再按母版画布变换 |
| `whale-girl-done.png` | 任务完成 | `b7ceaa411f3ac5875d6a3347da41dbfb78152f462267dadff8cfc3279d121d1f` | `6b766783ea9ccf9077630ce013f031fc549c5ad5f09187ee5988cc3553093285` | 同上 |
| `whale-girl-error.png` | 出错 | `5168a42824deb7e83f35297fc4e72f104df542e902da9e60ad0b99ac49bc0051` | `c29047e50181b7332754c3c7b8d20d52ddee44de49893a25f7d4048d9a70baab` | 源图 RGBA；低 alpha 杂点清零、主体归一、按母版同一画布变换缩放 |

对齐方式与母版一致：1254×1254 源画布贴到 1342×1342 透明画布的 (25,44)，再用预乘 alpha + Lanczos 缩到 1024×1024，因此 work/wait/done/error 切换时脸部与帽饰位置不漂移。`stopped`、`idle`、离线沿用母版 `whale-girl.png`（SHA-256 `38f10698e32d7369bddea82b563b260da2fa07d7d2e941575658db6796be7169`）。

## 其他素材

- `assets/sounds/approval.wav`、`done.wav`、`error.wav`、`progress.wav`、`question.wav`：由 `tools/make-sounds.mjs` 原创合成的短干音效（FM 叮、软底鼓、气泡短音），不含第三方采样，不含电吉他音色。
- `icon.png`：插件图标，256×256 RGBA PNG（浅雾蓝圆形底 + 小雾头像），由本插件母版立绘 `assets/whale-girl.png` 裁切 `(120,20)-(920,820)` 区域生成，可用 `tools/make-icon.py` 复现；旧版通用蓝色鲸鱼 `icon.svg` 已移除。
- `assets/pet.ico`：由本插件新立绘 `assets/whale-girl.png` 使用 Pillow 缩小的多尺寸 Windows 图标。
- 以上六张立绘的权利状态与说明同母版（用户原创设定下经第三方模型生成，保留来源记录）。
