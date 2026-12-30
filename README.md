## Windows 当前版本 3.6.2

Windows 界面、核心适配层及构建方法见 [Windows 说明](windows/README.md)。下方保留原 macOS 项目说明。

<p align="center">
  <img src="desktop/public/weread-icon.png" width="96" height="96" alt="WeRead 微阅 图标">
</p>

<h1 align="center">微阅 · WeRead</h1>

<p align="center">开源、免费、本地运行的 macOS 公众号阅读器</p>

<p align="center">
  <img alt="macOS 13+" src="https://img.shields.io/badge/macOS-13%2B-2D6756?style=flat-square">
  <img alt="Apple Silicon" src="https://img.shields.io/badge/Apple%20Silicon-arm64-2D6756?style=flat-square">
  <img alt="MIT License" src="https://img.shields.io/badge/License-MIT-C88A43?style=flat-square">
  <img alt="Local first" src="https://img.shields.io/badge/数据-完全本地-2D6756?style=flat-square">
</p>

> 微阅（WeRead）是 [GZHReader](https://github.com/zhiwuyazhe-fjr/GZHReader)（MIT）的 macOS 移植与重构分支，独立维护，与原作者及腾讯、微信、微信读书均无关联或授权关系。

---

## 它能做什么

微阅把关注的公众号文章收进一个三栏桌面窗口：左侧是智能视图与公众号/分组树，中间是按时间排序的文章列表，右侧直接在应用内渲染微信原文正文。

- **通过文章链接关注公众号**  粘贴任意一篇 `mp.weixin.qq.com` 文章链接即可识别，无需记公众号 ID
- **自动刷新与分组**  可设刷新频率，把公众号归入分组后按分组浏览
- **三栏阅读**  全部文章 / 未读 / 星标，支持搜索、未读计数、单篇与全部已读
- **应用内正文**  抓取真实微信原文页并静态渲染（含图片）；失败时给出简短原因和「在浏览器中打开」
- **完全本地**  SQLite 存在本机，不上传文章、不收集遥测、不需要账号

界面预览（使用开发预览数据）：

![文章阅读页](docs/screenshots/articles.png)

![添加关注页](docs/screenshots/sources.png)

**当前不含**：AI 摘要（3.0.21 起移除）、每日简报、深色主题、Intel 版预编译包。

## 安装

### 下载 DMG

从本仓库的 Releases 页面下载 `WeRead_<版本>_arm64.dmg`（DMG 文件名用英文名，应用与磁盘卷名仍为「微阅」），打开后把「微阅」拖进「应用程序」。

> **关于 Gatekeeper**：本项目是开源免费软件，没有购买 Apple Developer Program（99 USD/年），因此发布包**未做 Developer ID 签名与公证**。首次打开若被拦截，可任选一种方式放行：
>
> - 打开「系统设置 → 隐私与安全性」，找到微阅，点「仍要打开」
> - 或在终端执行 `xattr -dr com.apple.quarantine /Applications/微阅.app`
>
> 这不是应用损坏，而是 macOS 对未签名应用的默认策略。介意的话建议从源码自行构建。

预编译包仅支持 **Apple Silicon (arm64)**；Intel Mac 请参考下面的源码构建。

### 从源码构建

本地构建不经过网络下载，不会带 quarantine 属性，也不需要开发者证书。

环境：macOS 13+、Python 3.11+、Node.js 22+、Rust stable、Xcode Command Line Tools。

```bash
git clone https://github.com/hlk19980333-glitch/WeRead.git
cd WeRead
python3 -m venv .venv
./.venv/bin/python -m pip install -e ".[dev,build]"
npm --prefix desktop ci

./scripts/build_sidecar_mac.sh
export PATH="$HOME/.cargo/bin:$PATH"
npm --prefix desktop run tauri build -- --bundles app
```

产物在 `desktop/src-tauri/target/release/bundle/macos/微阅.app`。

**Python 核心有改动时必须先重新执行 `build_sidecar_mac.sh`**，`tauri build` 只会复制已有的 sidecar。脚本会按 `uname -m` 自动选择 `aarch64-apple-darwin` 或 `x86_64-apple-darwin`，也可以显式传入目标三元组。

生成 DMG：

```bash
mkdir -p /tmp/weread-dmg
cp -R "desktop/src-tauri/target/release/bundle/macos/微阅.app" /tmp/weread-dmg/
/usr/bin/hdiutil create -volname "微阅" -srcfolder /tmp/weread-dmg -ov -format UDZO WeRead.dmg
```

`desktop/src-tauri/tauri.conf.json` 中的 `plugins.updater.endpoints` 已指向本仓库。开源版不提供签名更新包，自动更新检查失败时会静默跳过，建议通过 Releases 手动下载新版本。

## 使用

1. 打开「添加关注」，粘贴一篇公众号文章链接，点「识别公众号」→「开始关注」。
2. 首次同步会打开 Chrome/Edge 完成微信读书扫码与人机验证。
3. 点击列表中的文章，右侧自动加载正文；自动选中不会消耗未读状态，主动点击才标记已读。

微信侧可能要求重新验证。验证产生的授权票是一次性的，微阅只使用浏览器已成功返回的结果，不会在后台重放该票据。

## 数据与隐私

```text
~/Library/Application Support/微阅/workspace-v3/
  gzhreader.db      SQLite（WAL + FTS5）
  backups/          每日备份
  browser/          浏览器会话
  logs/             运行日志
  secrets/          本地凭据
```

文章、设置、已读状态全部保存在本机。应用不监听本地 HTTP 端口，桌面端与 Python 核心通过 stdin/stdout 的 JSON-RPC 通信。排查同步或正文问题时，优先看 `logs/gzhreader-core.log`。

## 技术架构

```text
Tauri 2 + Vue 3 + TypeScript + Vite
            ↕  JSON-RPC over stdin/stdout
Python sidecar（PyInstaller 打包）
            ↕
微信读书列表接口 / mp.weixin.qq.com 原文页
            ↕
SQLite（WAL、FTS5、分组、已读）
```

- 正文优先直接抓数据库里已存的真实 `mp.weixin.qq.com` 链接（公开页面、不需要凭据）；微信读书代理接口仅作降级。
- 微信原文 `#js_content` 默认带 `visibility:hidden` / `opacity:0`，静态渲染前会清理隐藏样式；图片改用 `data-src` 并加 `referrerpolicy="no-referrer"`。
- 代码里保留 `com.gzhreader.desktop`、`gzhreader-core` 等历史技术标识，改动会破坏构建与数据路径；产品名统一为「微阅」。

## 已知限制

- 微信读书 Web 接口不是公开 API，随时可能变化；授权过期需在浏览器重新验证，无法保证完全无人值守。
- 少数文章在授权票过期时无法恢复真实原文链接，应用内会显示失败原因，可改用「在浏览器中打开」。
- Python sidecar 的 RPC 是单线程串行，切换视图时的自动预览（真实网络约 10～17 秒）可能排在后续点击之前。
- 仅浅色主题；仅提供 arm64 预编译包。

## 合规与免责

微阅是**非官方**的第三方阅读工具，不使用微信官方 API，与腾讯、微信、微信读书没有任何授权或合作关系。文章版权归原作者及公众号所有；本工具仅在本地缓存以供个人阅读，不提供内容分发、不绕过付费墙、不抓取付费内容。

使用第三方接口可能违反相应服务条款并影响账号状态，请自行评估。作者不对任何账号、数据或法律风险负责。如果你是内容权利方并希望下架相关内容或功能，欢迎提 issue。

## 参与贡献

欢迎 issue 与 PR。几点约定：

- 产品中文名「微阅」，对外英文名 **WeRead**（不要用拼音 WeiYue）；用户可见文案、窗口标题、应用与磁盘卷名一律用「微阅」，技术标识保持 `gzhreader-*` 不变。
- 只做浅色版，全篇无衬线，新增样式优先使用 `desktop/src/style.css` 里的设计令牌。
- 改动 Python 核心后跑 `./.venv/bin/python -m pytest` 并重打 sidecar；前端改动跑 `npm --prefix desktop run build`。
- 交付前用 WebKit（与 WKWebView 同引擎）截图检查全部文章、添加关注、设置三页，确认无横向溢出与控制台错误。

仓库里保留了上游 GZHReader 的 Windows 构建脚本，其 CI 已改为仅手动触发；微阅本身只维护 macOS 版本，日常检查与发版都在 macOS runner 上运行。

## 致谢

- [zhiwuyazhe-fjr/GZHReader](https://github.com/zhiwuyazhe-fjr/GZHReader) — 原始项目，MIT，Copyright (c) 2026 zhiwuyazhe_fjr
- [rachelos/we-mp-rss](https://github.com/rachelos/we-mp-rss) — 微信读书解析思路，MIT，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

## License

[MIT](LICENSE) — 开源、免费，可自由使用、修改与再发布，须保留原版权与许可声明。
