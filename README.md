# Herdr Orca

> **项目来源**　原作是 [VladTemp27/herdr-orca](https://github.com/VladTemp27/herdr-orca)（Orca for Herdr）。本项目基于其分支 [ybbapp/herdr-orca](https://github.com/ybbapp/herdr-orca) 的 [`976f6a7`](https://github.com/ybbapp/herdr-orca/commit/976f6a7442385b34708afb03c5046cd9e410e57e) 继续开发，由 [formycity](https://github.com/formycity) 独立维护。感谢两个上游项目的作者和贡献者。

一套可迁移的 Herdr 桌面插件和布局，包含 24 个 mod。按仓库管理 Git worktree，点击项目旁的 `+` 打开弹窗，确认后创建随机英文分支，收到首条任务后由 Codex 生成英文分支名。目录保持原名。

本版本在上游布局和插件的基础上，增加了中文 Git 操作、多平台 PR / MR 支持、跨平台安装脚本和工作区资源清理。交互设计参考 [Orca](https://github.com/stablyai/orca)。

[Apache-2.0 许可证](LICENSE) · [版权声明](NOTICE) · [第三方组件与致谢](THIRD_PARTY.md)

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
5. 点击 **项目** 旁的 `+` 添加本机仓库。点击仓库旁的 `+` 打开 创建工作区，检查项目、基分支、分支名和 Agent 后确认创建。按 Esc 取消。新建空项目会尝试创建一个空的初始提交。

安装程序使用 Python 标准库，离线复制布局和插件，按目标系统生成工具路径。只合并 `layout:orca` 下的插件按键，保留全局按键、其他布局和账号状态。请通过安装脚本部署，直接复制 mods 会缺少本机适配文件。升级后重新执行相同命令即可。

## 配置与恢复

默认配置目录为 `~/.config/herdr-app`，优先读取 `HERDR_APP_HOME`，其次读取 `XDG_CONFIG_HOME`。可用 `--home "目录"` 指向已初始化的配置目录，或用 `--dry-run` 预览变更数量。

安装会更新同名文件，原文件备份到配置目录旁的 `herdr-orca-backups`。若需撤销，先切回 `main` 并退出 Herdr，再执行以下命令，将引号中的内容换成安装时打印的实际备份目录。多次更新请从最近一次开始回滚。若文件在安装后又被修改，脚本会停止以免覆盖新改动。

- macOS / Linux 使用 `python3 install.py --rollback "备份目录"`
- Windows 使用 `py -3 .\\install.py --rollback "备份目录"`

## 变更面板

在 orca 布局打开「变更」面板。适用于本机 Git 工作区。

- 顶部显示当前分支、比较目标和 PR 入口。主按钮随状态切换，首次推送显示 发布分支，之后显示 推送、拉取 或 同步 和提交数量。右侧下拉菜单包含远程操作。
- 所有更改 可切换为 未提交 或 已提交。放大镜按路径过滤，过滤期间隐藏批量暂存入口。推送后仍可相对目标分支查看文件差异。
- 有本地改动时提前点击 创建 PR，会先进入 准备创建 PR。手动完成暂存、提交和同步后进入 PR 表单。若已有可用提交，可以选择 仅使用已提交内容。已有 PR 可从 查看 PR 打开。
- 主按钮行为参考 [Orca 的状态判断](https://github.com/stablyai/orca/blob/main/src/shared/source-control/decisions/source-control-primary-action-decision.ts)，在 Herdr 中独立实现。

- 有改动时点击 暂存文件 或逐个暂存，填写提交信息后点击提交。输入框内可按 macOS 的 Cmd+Enter 或 Windows 的 Ctrl+Enter。已有的 修改上次提交和提交历史 入口保留。
- 本地文件变化会触发刷新，连续写入时合并处理。变更面板默认每 60 秒复查一次，窗口失焦时延长到 5 分钟，隐藏时暂停自动查询。侧栏、状态栏和变更面板共享 PR 状态，手动刷新无需等到下轮定时检查。
- ↑ 和 ↓ 依据本地保存的远端引用计算。获取 刷新引用，拉取 只做快进，推送 推送到所示远端的同名分支并设置跟踪。优先选用跟踪的远端，其次是 origin 或唯一远端。新任务不会直接推到继承的不同名分支。
- 同步 先获取更新。分叉时点击 Merge & 推送 才合并并推送。冲突时停止，保留现场供处理。没有强推。
- GitHub.com 仓库需要安装 GitHub CLI 并执行 `gh auth login`。在非默认分支点击 创建 PR，已有 PR 会打开详情。可以编辑 目标分支、标题和描述，勾选 草稿。若分支尚未同步，先点击 推送、拉取 或 同步，再单独点击创建。支持同仓库 PR。
- 点击 AI 生成 会使用本机 Codex CLI 账号，将暂存区或相对远端基线的已提交 diff 交给 Codex，最多取 16000 个字符。常见敏感文件和字段会做基础过滤，无法保证消除所有敏感信息。生成结果可以修改，需手动提交或发布。

## Git 托管平台

在本地仓库的「变更」面板点击分支下方的平台名或「托管平台」。GitHub.com 沿用 gh，可直接测试连接。普通 Git 远端无需绑定即可获取、拉取和推送。

1. 选择 GitLab、Gitea 或 Gitee，填写实例的 HTTPS 根地址，例如 `https://git.example.com:8443/gitlab`。仅回环地址接受 HTTP。请先让系统信任企业证书。
2. 复制该实例的个人访问令牌，核对地址，点击「从剪贴板读取令牌并连接」。GitLab 需要具备操作目标项目的 API 权限，Gitea 需要读取用户、读写仓库和议题的权限。连接后可以覆盖剪贴板。点击「管理」可测试连接、更新或移除本机授权。
3. 返回「变更」，点击「创建 MR」或「创建 PR」。可查看同仓库请求、确认合并、打开网页版，也可以浏览和创建议题。跨仓库请求、复杂评审和其他合并策略请在平台网页处理。

每个实例保存一个账号。macOS 使用 Git 的 osxkeychain，Windows 需要 Git Credential Manager。配置与令牌不随插件包迁移，换机请重新授权。Git 推拉继续使用原来的 SSH 或 HTTPS 凭据。HTTPS 匹配域名、端口和路径前缀，SSH 按域名匹配唯一实例，重名时请使用 HTTPS。GitLab 支持多级群组。抓取和推送地址不一致时不启用平台操作。

GitLab 和 Gitea 合并时会提交预期的源分支 SHA。Gitee 和 CNB 在合并前重新读取源分支，服务端不保证锁定该 SHA。Gitea 和 CNB 的草稿采用 WIP 标题前缀。合并操作从右侧「变更」发起。

### 腾讯 CNB

安装官方 `@cnbcool/cnb-cli`，执行 `cnb login` 后再安装插件。已登录的机器可直接在「托管平台」点击「测试 CLI」。安装程序记录本机命令路径，更新 Node 或 CLI 安装位置后可以重新运行安装程序。插件通过 CLI 的 JSON 输出读取数据，不读取 CLI 凭据文件。也可手动绑定 `https://cnb.cool` 的访问令牌，绑定后优先使用该令牌调用 [CNB OpenAPI](https://api.cnb.cool/)。移除手动授权后恢复使用 CLI。

### 左侧徽标和独立议题窗口

- 本地工作区按远端、当前分支和提交匹配 PR 或 MR。点击左侧徽标查看详情，按住 Cmd 或 Ctrl 点击可在浏览器打开。已合并、已关闭记录只匹配相同的提交，删除操作仍要重新检查。
- 点击右侧「变更」里的「议题」或运行 `herdr-app do mod.open --name issues`。GitLab、Gitea、Gitee 和 CNB 跟随当前本地仓库，可分页浏览、按本页标题或编号筛选、打开详情和评论、创建或关闭议题并重新打开。GitHub 保留原来的仓库选择和 Projects 视图。
- 仅 GitHub 继续支持通过远程机器读取徽标。其他平台需要在本机检出仓库。

## 合并与删除工作区

- GitHub 在「变更」中打开「查看 PR」，选择压缩合并、创建合并提交或变基合并。确认时核对 PR 的最新提交。合并完成后，可以从 PR 详情或「变更」面板选择「删除工作区」。
- 确认框分别显示工作区目录和本地分支的处理结果。已合并的本地分支随工作区一起删除。程序会检查目标分支的提交历史，或核对同仓库 PR 或 MR 的合并状态、分支名和提交。只有当前分支已确认合并且工作区干净时才允许删除。未合并、合并后有新提交或状态无法确认时，工作区目录和本地分支均保留。打开窗口与确认删除时各检查一次。有远端时需能读取远端默认分支，避免依据过期的本地缓存删除。不会主动删除远端分支。
- 主工作区不可删除。本地工作区有未保存到 Git 的改动、未跟踪或被忽略文件时，先处理这些文件。多个空间共用同一目录时仅关闭当前空间。
- 参考 [Orca v1.4.322 工作区清理逻辑](https://github.com/stablyai/orca/blob/v1.4.322/src/main/git/worktrees/removal/worktree-branch-removal.ts)。本地版本不提供强制删除未合并分支的功能。

## 分支命名与数据范围

- 仅处理这套布局创建的本地随机分支。手动命名、切换分支、有上游或本地已记录同名远端分支的情况会跳过。不会推送分支。
- 从工作目录匹配的 Codex 或 Claude Code 本地会话中提取首条任务，取前 800 个字符并做基础过滤，交给额外一次 `codex exec --ephemeral` 生成英文名，使用当前 Codex 账号的额度。请勿在首条任务中包含机密信息。命名请求在临时目录中以只读模式运行。输出不合规或调用失败时保留随机名称。
- 安装包不携带登录信息、项目清单、仓库、会话、历史 worktree 或个人终端配置。新机器请自行登录各服务并在项目中选择仓库。
- GitHub 功能需 `gh` 登录。自动化、通知、资源统计等上游附加功能依赖本机工具，部分使用 Unix 命令。Windows 以本地 Git 为目标，不包含 WSL 与 Windows 混合路径的适配。

## 开发和验证

本仓库已包含 Better Changes 和 Better Config。上游的布局设计见 [RECIPE.md](RECIPE.md)，安装步骤以本文为准。

- 执行 `python3 tests/test_portable.py` 验证安装、回滚、路径、分支保护与英文格式。Windows 将 python3 换成 py -3。
- 执行 `python3 -B tests/test_source_control.py` 验证本地远端同步、冲突、分支保护和模拟 PR 发布。
- 执行 `node tests/cleanup.mjs` 验证删除工作区、合并证明和分支保护。
- 执行 `node tests/actions.mjs` 验证主按钮状态和同步数量。
- 执行 `node tests/watchers.mjs` 验证工作区关闭、共享 Git 监听和快速重开时的资源释放。
- 执行 `node tests/pacing.mjs` 验证文件事件合并、慢查询退避和后台 PR 查询频率。
- 执行 `node tests/paths.mjs` 验证 Windows 路径和随机命名。Node.js 仅用于开发测试。
- 修改源码后执行安装命令。打包已提交的版本可用 `git archive --format=zip --prefix=herdr-orca/ -o Herdr-Orca-Portable.zip HEAD`。

macOS 上用 Herdr 0.1.21 检查了 24 个插件。Windows 路径和按键通过模拟测试，Windows 和 Linux 桌面尚未真机验收。
