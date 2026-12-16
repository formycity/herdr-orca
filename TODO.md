# TODO

## 1. 弹出式 `default` Workspace（快速手动终端窗口）

- **状态**：待定（暂不做路线抉择）
- **日期**：2026-12-16

### 背景与意图
- 希望在 Herdr 内提供一个供人类随时手动执行/验证命令的独立弹出窗口（类似 iTerm2 Hotkey Window 的半屏呼出体验），减少多开一个终端软件的切换成本。
- **核心要求**：背后必须是**完整持久的独立 workspace**（保留所有 tab、cwd、历史输出和后台进程），而不是临时一次性 shell。
- **命名约定**：特殊 workspace 默认命名为 `default`（可做成 mod 配置项），与其他 workspace 并列存在侧边栏里；首次呼出时若本机不存在名为 `default` 的 space，则自动创建一个。

### 已核对的 Herdr 能力边界
- `Herdr.app` 原生不支持 macOS 系统级全局热键（`RegisterEventHotKey`）或盖在其他全屏 App 上方的独立系统浮窗（`NSPanel` / `canJoinAllSpaces`）。
- 布局块 `content` 仅支持 `{ "tab": "active" }`、`{ "terminal": "<id>" }`、`{ "mod": "..." }`、`{ "agent": "focused" }`，不支持直接渲染非当前激活 space 的 `{ "space": "<id>" }` / `{ "tab": "<id>" }`。
- `panes()` 仅返回 tab 下扁平的 pane 列表，不暴露任意嵌套分屏树与权重。
- `Herdr.app` 与 `herdr-core` 为 client-server 架构：不同 `HERDR_APP_HOME` 启动的多个 Herdr 窗口共享同一套 `herdr-core` 终端与 space 文档，各自独立维护 `view.json` 的选中状态。

### 候选实现路线
- **路线 A：主窗口内纯 Mod 弹出窗（`openOverlay({ kind: "window", layout })`）**
  - 不新增进程，纯 Mod 随仓库部署；在当前主窗口内按热键呼出/收起半屏覆盖窗，顶栏展示 `default` 的 tabs（切换、新建、关闭、`↗` 跳主窗口、`✕` 收起），`Esc` 正常进终端，打开自动 `pane.focus { terminal }`。
  - 妥协：只能在 Herdr 前台触发（或由外部系统快捷键先切出整个主窗口）；单 pane tab 100% 一致，多 pane 复杂嵌套分屏在浮窗内只能并排近似展示。
- **路线 B：独立轻量半屏 Herdr 窗口（`HERDR_APP_HOME` 第二实例）**
  - 单独配置一个极简 layout（无侧边栏、仅 tab 栏 + 原生 `{ "tab": "active" }`），固定停在 `default` workspace；100% 原生分屏与快捷键，且不干扰主 Herdr 窗口。
  - 配合一条 macOS 快捷指令全局热键可在任意 App 里仅拉起这个半屏小窗，不遮挡主窗口外的其余屏幕。
  - 妥协：多一个常驻 Herdr 窗口进程，跨 App 热键需配一次 macOS 系统快捷键。

### 待决策项（重启该任务时确认）
- [ ] 选择 **路线 A** 还是 **路线 B**
- [ ] 默认快捷键（例如 ``ctrl-` `` / `cmd-shift-j` / `alt-space`）
- [ ] 默认窗口尺寸（如宽 `0.9` × 高 `0.5`）与初始位置（顶部 / 居中 / 底部）
