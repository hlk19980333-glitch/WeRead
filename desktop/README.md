# 微阅 Desktop

桌面端使用 Tauri 2、Vue 3、TypeScript 和 Vite，需要 Node.js 22+ 与 Rust stable。

```bash
npm ci
npm run dev        # 浏览器预览（mock 数据，不连接真实微信）
npm test           # RPC 客户端回归测试
npm run build      # vue-tsc -b + vite build
```

完整桌面构建请从仓库根目录执行，详见根目录 README：

```bash
./scripts/build_sidecar_mac.sh
export PATH="$HOME/.cargo/bin:$PATH"
npm --prefix desktop run tauri build -- --bundles app
```

`src-tauri/binaries/` 下需要有与本机架构匹配的 `gzhreader-core-<target-triple>`，由 `build_sidecar_mac.sh` 按 `uname -m` 生成。`tauri build` 只复制已有 sidecar，Python 核心改动后必须先重新构建。

## 目录

- `src/App.vue` 三栏界面、页面状态与阅读区
- `src/composables/useWorkspace.ts` 业务状态与后端调用
- `src/lib/rpc-client.ts` 桌面进程与请求生命周期
- `src/lib/preview.ts` 浏览器预览 mock 数据
- `src/style.css` 设计令牌与全部样式
- `src-tauri/` Rust 壳、Capabilities 与打包配置

设置页当前只保留刷新频率、登录后自动启动、检查更新；智能摘要与每日简报已移除。
