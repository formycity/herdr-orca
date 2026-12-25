# Herdr Orca

一套可迁移的 Herdr 桌面插件和布局，包含 24 个 mod。按仓库管理 Git worktree，点击项目旁的 `+` 打开弹窗，确认后创建随机英文分支，收到首条任务后由 Codex 生成英文分支名。目录保持原名。

## 在新电脑安装

1. 安装 [Herdr 桌面版](https://herdr.dev/)，启动一次，等默认布局出现后退出。
2. 安装 Git 和 Python 3.9 或更新版本。Windows 使用原生 Python 和 Git for Windows。需要 AI 命名时，安装 Codex CLI 并运行 `codex login`。在新机器上单独配置 Git 提交身份。
3. 将项目或完整 ZIP 解压到本机，在含有 `install.py` 的目录打开终端，执行对应命令。

| 系统 | 安装命令 | 新建 worktree 弹窗 | 添加项目 |
| --- | --- | --- | --- |
| macOS | `python3 install.py` | ⌘N | ⌘⇧N |
| Windows PowerShell | `py -3 .\\install.py` | Ctrl+N | Ctrl+Shift+N |
| Linux | `python3 install.py` | Ctrl+N | Ctrl+Shift+N |

若 Windows 没有 `py` 启动器，可执行 `python .\\install.py`。用上述 Python 解释器长期运行插件，避免使用会被删除的临时环境。

4. 打开 Herdr，在命令面板中切换到 `orca`，或在能找到 Herdr CLI 的终端执行 `herdr-app do layout.switch --name orca`。切回 `main` 即可使用原布局。
5. 点击 **Projects** 旁的 `+` 添加本机仓库。点击仓库旁的 `+` 打开 Create worktree，检查项目、基分支、分支名和 Agent 后确认创建。按 Esc 取消。新建空项目会尝试创建一个空的初始提交。

安装程序使用 Python 标准库，离线复制布局和插件，按目标系统生成工具路径。只合并 `layout:orca` 下的插件按键，保留全局按键、其他布局和账号状态。请通过安装脚本部署，直接复制 mods 会缺少本机适配文件。升级后重新执行相同命令即可。

## 配置与恢复

默认配置目录为 `~/.config/herdr-app`，优先读取 `HERDR_APP_HOME`，其次读取 `XDG_CONFIG_HOME`。可用 `--home "目录"` 指向已初始化的配置目录，或用 `--dry-run` 预览变更数量。

安装会更新同名文件，原文件备份到配置目录旁的 `herdr-orca-backups`。若需撤销，先切回 `main` 并退出 Herdr，再执行以下命令，将引号中的内容换成安装时打印的实际备份目录。多次更新请从最近一次开始回滚。若文件在安装后又被修改，脚本会停止以免覆盖新改动。

- macOS / Linux 使用 `python3 install.py --rollback "备份目录"`
- Windows 使用 `py -3 .\\install.py --rollback "备份目录"`

## Changes 面板

在 orca 布局打开 Changes，选择 Changes 标签。适用于本机 Git 工作区。

- 顶部显示当前分支、比较目标和 PR 入口。主按钮随状态切换，首次推送显示 Publish Branch，之后显示 Push、Pull 或 Sync 和提交数量。右侧下拉菜单包含远程操作。
- All changes 可切换为 Uncommitted 或 Committed。放大镜按路径过滤，过滤期间隐藏批量暂存入口。推送后仍可相对目标分支查看文件差异。
- 有本地改动时提前点击 Create PR，会先进入 Prepare PR。手动完成暂存、提交和同步后进入 PR 表单。若已有可用提交，可以选择 Committed only。已有 PR 可从 View PR 打开。
- 主按钮行为参考 [Orca 的状态判断](https://github.com/stablyai/orca/blob/main/src/shared/source-control/decisions/source-control-primary-action-decision.ts)，在 Herdr 中独立实现。

- 有改动时点击 Stage Files 或逐个暂存，填写提交信息后点击 Commit。输入框内可按 macOS 的 Cmd+Enter 或 Windows 的 Ctrl+Enter。已有的 Amend 和 Commits 入口保留。
- ↑ 和 ↓ 依据本地保存的远端引用计算。Fetch 刷新引用，Pull 只做快进，Push 推送到所示远端的同名分支并设置跟踪。优先选用跟踪的远端，其次是 origin 或唯一远端。新任务不会直接推到继承的不同名分支。
- Sync 先获取更新。分叉时点击 Merge & Push 才合并并推送。冲突时停止，保留现场供处理。没有强推。
- GitHub.com 仓库需要安装 GitHub CLI 并执行 `gh auth login`。在非默认分支点击 Create PR，已有 PR 会打开详情。可以编辑 Base branch、标题和描述，勾选 Draft。若分支尚未同步，先点击 Push、Pull 或 Sync，再单独点击创建。支持同仓库 PR。
- 点击 Generate with AI 会使用本机 Codex CLI 账号，将暂存区或相对远端基线的已提交 diff 交给 Codex，最多取 16000 个字符。常见敏感文件和字段会做基础过滤，无法保证消除所有敏感信息。生成结果可以修改，需手动提交或发布。

## 分支命名与数据范围

- 仅处理这套布局创建的本地随机分支。手动命名、切换分支、有上游或本地已记录同名远端分支的情况会跳过。不会推送分支。
- 从工作目录匹配的 Codex 或 Claude Code 本地会话中提取首条任务，取前 800 个字符并做基础过滤，交给额外一次 `codex exec --ephemeral` 生成英文名，使用当前 Codex 账号的额度。请勿在首条任务中包含机密信息。命名请求在临时目录中以只读模式运行。输出不合规或调用失败时保留随机名称。
- 安装包不携带登录信息、项目清单、仓库、会话、历史 worktree 或个人终端配置。新机器请自行登录各服务并在 Projects 中选择仓库。
- GitHub 功能需 `gh` 登录。自动化、通知、资源统计等上游附加功能依赖本机工具，部分使用 Unix 命令。Windows 以本地 Git 为目标，不包含 WSL 与 Windows 混合路径的适配。

## 开发和验证

基于 [ybbapp/herdr-orca](https://github.com/ybbapp/herdr-orca/tree/976f6a7442385b34708afb03c5046cd9e410e57e) 的本地定制，已包含 Better Changes 和 Better Config。上游说明见 [RECIPE.md](RECIPE.md)，安装步骤以本文为准。许可证见 [THIRD_PARTY.md](THIRD_PARTY.md)。

- 执行 `python3 tests/test_portable.py` 验证安装、回滚、路径、分支保护与英文格式。Windows 将 python3 换成 py -3。
- 执行 `python3 -B tests/test_source_control.py` 验证本地远端同步、冲突、分支保护和模拟 PR 发布。
- 执行 `node tests/actions.mjs` 验证主按钮状态和同步数量。
- 执行 `node tests/paths.mjs` 验证 Windows 路径和随机命名。Node.js 仅用于开发测试。
- 修改源码后执行安装命令。打包已提交的版本可用 `git archive --format=zip --prefix=herdr-orca/ -o Herdr-Orca-Portable.zip HEAD`。

macOS 上用 Herdr 0.1.21 检查了 24 个插件。Windows 路径和按键通过模拟测试，Windows 和 Linux 桌面尚未真机验收。
