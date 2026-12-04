# 微阅 UI 重构：GitHub 参考调研

> 背景：用户认为先前 A-D 四套原型「都不好」，要求先到 GitHub 找真实产品参考。
> 说明：以下内容来自 GitHub 仓库页与 README。部分截图托管在 `github.com/user-attachments`，当前环境无法把图片拉到本地内联，链接已保留，可直接打开查看。

## 结论先行

和微阅最接近的不是「杂志首页」或「卡片墙」，而是 **本地优先的三栏阅读工作台**：

1. **Papr** — 本地优先 RSS 阅读器，Tauri，最接近微阅的产品形态。
2. **Clip** — 三栏布局 + 专注阅读 + 键盘驱动，MIT，布局最值得直接借鉴。
3. **LightRead** — Tauri 2 + Vue 3 + TypeScript，技术栈几乎一致，场景面板设计值得借鉴。
4. **Readest** — 成熟跨平台阅读器，阅读细节与数据产品设计值得学习。
5. **Folo** — 现代信息流 + AI 侧栏，交互模式先进，但视觉不宜照搬。

建议新方向：**「Papr/Clip 式三栏信息架构 + LightRead 式场景面板 + 微阅墨绿令牌」**，不再沿用之前 A-D 原型。

---

## 1. Papr — 本地优先 RSS 阅读器

- 仓库：<https://github.com/l0ng-ai/papr>
- 技术：Tauri，`papr-core` Rust crate，本地 SQLite，桌面端 + Agent CLI 共用同一数据库
- 许可证：MIT
- 截图：<https://github.com/l0ng-ai/papr/blob/main/docs/screenshot.webp>

### 界面与信息架构

- Feeds & Folders：订阅源与文件夹组织，支持 OPML。
- Smart Views：**All / Unread / Starred / Read Later**，带实时计数。
- Tags & Rules：颜色标签 + 自动打标规则。
- Full-text：摘要源可抓取全文。
- AI：摘要、文章问答、digest，BYO API key。
- Audio：内置播放器，跟随文章连续播放。
- FreshRSS 同步，本地优先，无账号无云端。

### 值得借鉴

- 「智能视图 + 实时计数」非常适合微阅侧栏：全部文章、未读、稍后读、已读可以按视图组织，而不只是公众号树。
- 标签与规则可用于补强现有分组：分组是人工结构，标签规则是自动结构。
- 工具层与内容层分离，界面不靠大卡片堆砌，适合长时间阅读。

---

## 2. Clip — 简单好用的跨平台 RSS 阅读器

- 仓库：<https://github.com/clip-rss/clip>
- 技术：Wails v3 + React 18 + TypeScript + Tailwind CSS 4 + SQLite
- 许可证：MIT
- 截图 1：<https://github.com/clip-rss/clip/blob/main/screenshot/screenshot_1.png>
- 截图 2：<https://github.com/clip-rss/clip/blob/main/screenshot/screenshot_2.png>

### 界面与信息架构

- 明确的三栏布局：**左侧源/文件夹树 · 中间文章列表 · 右侧阅读视图**。
- 专注阅读：全文阅读视图 + distraction-free 模式。
- 订阅管理：添加源、文件夹整理、OPML 导入导出。
- 快速搜索：标题、摘要、笔记全文搜索。
- 笔记、桌面通知、键盘快捷键、离线缓存。

### 值得借鉴

- 微阅当前是两栏（侧栏 + 列表），点击文章直接跳网页。若要做真正的 UI 重构，**三栏布局是最自然的结构升级**：左侧公众号/分组，中间文章列表，右侧本地摘要/原文预览。
- 专注阅读模式可解决「列表页太吵」的问题。
- 键盘驱动是桌面工具质感的重要来源；当前微阅还没有系统级快捷键。

---

## 3. LightRead 轻阅 — 同技术栈参考

- 仓库：<https://github.com/yzfly/LightRead>
- 技术：**Vue 3 + TypeScript + Tauri 2 / Rust**，与微阅技术栈几乎一致
- 许可证：AGPL-3.0-or-later（只借鉴设计，不复用源码）
- 截图：
  - 本地书库：<https://github.com/yzfly/LightRead/blob/main/docs/screenshots/feature-library.png>
  - 阅读模式：<https://github.com/yzfly/LightRead/blob/main/docs/screenshots/feature-reading-modes.png>
  - 听书面板：<https://github.com/yzfly/LightRead/blob/main/docs/screenshots/feature-listen.png>

### 界面与信息架构

- 桌面端：本地书库 / 阅读器 / 阅读模式面板 / 听书 / 书源 / 阅读记录。
- 阅读器：中央正文区，顶部极简工具栏，底部状态栏，选区工具条 + 底部译文/笔记抽屉。
- 设置被拆成场景面板：排版面板、阅读模式面板、听书面板，而不是堆在一个设置页。
- 组件化：`ListenCapsule.vue` 把顶栏控件与浮动胶囊统一成一个组件。

### 值得借鉴

- 微阅可以把「只看未读 / 全部已读 / 刷新 / 搜索」从页面顶部拆成更清晰的命令区。
- 对文章做轻量「预览抽屉」：不替代网页原文，但在列表与原文之间加一层快速判断。
- 高频设置场景化，减少设置页负担。
- 注意 AGPL：借鉴交互模式可以，复制代码/组件有开源义务。

---

## 4. Readest — 成熟阅读器细节参考

- 仓库：<https://github.com/readest/readest>
- 技术：Next.js + Tauri + TypeScript + Rust/Turso/Supabase，多端 monorepo
- 许可证：AGPL-3.0
- 官网：<https://readest.com>

### 界面与体验细节

- 阅读统计按语言统计，并展示周/月/年趋势。
- Notebook、批注、AI 问答分区明确，不混在一个面板。
- 支持 light / dark / e-ink / RTL 多场景。
- 面包屑在窄屏下的精细策略：父级先收缩，当前页保持完整，返回按钮触控区保持 44px。
- CJK TTS 分句处理（引号、括号归属）非常细致。
- Send to Readest：邮件、网页上传、系统分享、浏览器扩展统一入库。

### 值得借鉴

- 中文排版细节：标题截断、URL 后中文标点、面包屑省略策略。
- 「阅读数据」可以作为微阅后续差异化，但不应作为第一版重构重点。
- 触控/点击命中区不低于 44px，控件视觉可以小但命中区不能缩。

---

## 5. Folo — 现代信息流与 AI 侧栏参考

- 仓库：<https://github.com/RSSNext/Folo>
- 技术：React + Electron + React Native + Tailwind/NativeWind，monorepo
- 许可证：AGPL-3.0
- 主视觉截图：<https://github.com/user-attachments/assets/95bd0348-4b32-453d-8a8d-4a6ebede81fa>
- AI 简报截图：<https://github.com/user-attachments/assets/12b4a8bb-1590-4d5b-8e1a-8967456de1ce>

### 界面与体验细节

- 三栏：订阅源 / 信息流 / 内容或 AI 面板。
- 可拖拽面板 `PanelSplitter` + `useResizable`。
- AI 上下文以 chips 显示：当前文章、选中段落、订阅源、最近 5 篇。
- 统一的 loading / error / empty state。
- 快捷键和命令菜单。
- GlassButton 有 glass / flat 两种风格，但正文区保持克制。

### 值得借鉴

- 可调整栏宽与面板状态，桌面专业感很强。
- 上下文 chips 适合未来把「摘要服务 / AI 问答」接进微阅。
- 不建议照搬玻璃拟态和橙色品牌；微阅仍应保持墨绿 + 阅读克制。

---

## 给微阅的新方向建议（待你确认）

不要再在 A-D 里选。建议以 **Clip / Papr 的三栏结构** 为骨架，吸收 **LightRead 的场景面板**，保留微阅的墨绿与无衬线：

```text
┌─ 侧栏 200-220 ─┬─ 文章列表 420-520 ─┬─ 预览/摘要 360-∞ ─┐
│ 智能视图        │ 搜索 / 筛选 / 排序  │ 当前文章预览       │
│ 全部/未读/稍后  │ 紧凑文章行          │ 原文入口           │
│ 分组树          │ 未读/已读状态       │ 摘要/要点(可选)    │
│ 公众号          │                     │                    │
└────────────────┴────────────────────┴────────────────────┘
```

关键变化：

1. 从两栏升级为三栏，点击文章先在右侧预览，不立刻跳出网页；仍保留「打开微信原文」。
2. 侧栏顶部加入智能视图与实时计数，分组树下移。
3. 搜索/刷新/排序进入列表工具栏，不再和标题抢空间。
4. 用统一的 Lucide / Phosphor 图标系统；只借鉴参考项目设计，不复用 AGPL 代码。
5. 仍只做浅色版，不恢复深色入口。

请你指定一个对标方向：

- 偏 Papr：更克制、本地工具感；
- 偏 Clip：更明确的三栏 + 专注阅读；
- 偏 LightRead：更阅读器化、场景面板更多；
- 偏 Folo：更现代信息流 + AI 侧栏（需控制视觉不过度）。
