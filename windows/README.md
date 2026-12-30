# Windows 3.6.2

这是当前 Windows 便携版的完整源码。界面已升级到 3.6.2，保留本地数据库与原有微信读书连接流程。macOS 打包未在本次更新中验证。

## 构建

在仓库根目录使用 PowerShell，安装 Python、Node.js 和 Git 后执行以下命令。

```powershell
python -m venv .venv
.venv/Scripts/python.exe -m pip install -e ".[build,dev]"
npm --prefix desktop ci
npm --prefix windows ci
.venv/Scripts/python.exe windows/build.py
```

产物位于 build/WeRead-x64-3.6.2。请保留整个目录。应用入口为 WeRead.exe。Electron 主进程加载 resources/app/core-speed/reader.exe。

## 验证

```powershell
.venv/Scripts/python.exe windows/build.py --test-only
$env:PYTHON=(Resolve-Path .venv/Scripts/python.exe).Path
node windows/tests/renderer.cjs
node windows/tests/follow.cjs
node windows/tests/popup.cjs
```

界面测试需要本机安装 Chrome。构建测试使用临时数据库。启动、标题栏、侧栏右键、浮窗和短版筛选在 Windows 上已做过隔离验证。真实账号在线验证尚未完整回归。

## 本版行为

- 简洁浅色三栏阅读，36px 自定义标题栏，原生窗口按钮。
- 左侧右键移动、创建和删除分组，取消关注会提示本地文章一并删除。
- Ctrl+K 打开添加关注浮窗，可搜索现有订阅。
- 一键刷新全部，验证仍使用独立浏览器窗口。
- 原文无法获取时展示明确标注的本地正文或来源摘要。
- 默认隐藏同页存在匹配长文的疑似短版，设置中可开启显示。未读、星标和搜索结果保留。
- 短版判定为保守启发式，并非微信官方内容类型识别。
- 不含深色模式及新增 AI 功能。

shadcn-vue 参考组件的 MIT 许可见 shadcn-vue-LICENSE.txt。

