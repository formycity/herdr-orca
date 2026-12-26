# Herdr Orca 使用参考

[返回首页](../README.md)

## 安装、迁移与回滚

安装包已包含 Better Changes 和 Better Config。请运行 `install.py`，脚本会生成本机工具路径，只合并 `layout:orca` 下的快捷键。直接复制 `mods/` 会缺少适配文件。安装前可加 `--dry-run` 预览变更数量。

默认配置目录为 `~/.config/herdr-app`。脚本优先读取 `HERDR_APP_HOME`，其次读取 `XDG_CONFIG_HOME`，也可用 `--home "目录"` 指定已初始化的 Herdr 配置目录。若终端能找到 Herdr CLI，可运行 `herdr-app do layout.switch --name orca` 切换布局。

换机时需重新添加仓库、配置 Git 提交身份并登录各服务。安装包不携带项目清单、仓库、会话、历史 worktree、账号或个人终端配置。请保留安装时使用的 Python 解释器。Windows 使用原生 Python 和 Git for Windows，缺少 `py` 时可用 `python .\install.py`。暂不支持 WSL 与 Windows 混合路径。部分自动化、通知和资源统计功能依赖 Unix 命令。

安装脚本将原文件备份到配置目录旁的 `herdr-orca-backups`。要回滚，先切回 `main` 并退出 Herdr，再将下表中的“备份目录”替换为安装时打印的路径。从最近一次备份开始逐次回滚。若安装后文件又被修改，脚本会停止，避免覆盖后续改动。

| 系统 | 回滚命令 |
| --- | --- |
| macOS / Linux | `python3 install.py --rollback "备份目录"` |
| Windows PowerShell | `py -3 .\install.py --rollback "备份目录"` |

## CLI 启动参数

在 **插件设置 → CLI 启动参数**，从 **设置范围** 选择全局或侧栏中的本地项目。当前项目带有 **（当前）** 标记，同名项目可按路径区分。切换到 **Git 与 AI** 时，设置范围保持不变。

选择默认 CLI 后，新工作区会预选它，仍可临时切换。标签栏 **+** 菜单将指定的 CLI 排在智能体首位，按 `1` 启动。全局也可选 **上次使用** 或 **仅打开终端**。项目优先使用自己的设置，选 **跟随全局** 可取消覆盖。

展开已安装的 CLI，输入附加参数后按回车或移开焦点。比如在 Antigravity 下填 `--effort high`，路径含空格时用引号包住路径。项目设置在同一仓库的 worktree 之间共享。

点击标签栏 **+** 后直接选 CLI 或按数字键使用默认参数。点名称右侧的 **⋮** 可以只改本次启动，清空后启动可临时忽略默认参数。新建本地工作区也会使用默认值。远程工作区、Git 文案生成、分支命名和冲突任务不会自动套用这些参数。默认参数保存在本机 Herdr 配置中，请勿填入密钥。

## Git 操作与工作区清理

新建空项目时，插件会尝试创建一个空的初始提交。打开 **变更** 后，可按路径筛选文件，切换未提交和已提交的差异。筛选期间隐藏批量暂存入口。填写提交信息后可按 ⌘Enter 或 Ctrl+Enter 提交。

本地提交后，面板会核对当前远端的同名分支。仅本地领先时显示 **推送**，双方都有新提交时显示 **同步**，仅远端领先时显示 **拉取**。默认分支不提示向自身创建 PR。网络不可用时沿用已知的远端记录。选择 **获取** 可手动刷新，**拉取** 只做快进。推送会使用所示远端的同名分支并设置跟踪。同步时先获取更新，分叉后需手动确认合并并推送。遇到冲突时流程停止，保留现场供处理，不会强推。

有未提交的改动时，**创建 PR** 会引导你完成暂存、提交和同步。已有可用提交时也可选择 **仅使用已提交内容**。推送后仍能相对目标分支查看差异。GitHub 支持压缩合并、创建合并提交和变基合并。

删除工作区前，插件会在打开确认框和确认删除时各检查一次。它会核对目标分支历史，或核对同仓库 PR / MR 的合并状态、源分支名和提交。有远端时需能读取远端默认分支。多个空间共用一个目录时，只关闭当前空间。

文件变化会触发刷新，连续写入时合并处理。变更面板默认每 60 秒复查一次，窗口失焦时延长到 5 分钟，隐藏时暂停自动查询。侧栏、状态栏和变更面板共享 PR 状态。同一仓库的 worktree 共用 Git 监听，最后一个工作区关闭时释放。

交互参考 Orca 的[主按钮状态判断](https://github.com/stablyai/orca/blob/main/src/shared/source-control/decisions/source-control-primary-action-decision.ts)和[工作区清理逻辑](https://github.com/stablyai/orca/blob/v1.4.322/src/main/git/worktrees/removal/worktree-branch-removal.ts)。

## 平台授权与议题

自建实例填写完整 HTTPS 根地址，例如 `https://git.example.com:8443/gitlab`。仅回环地址接受 HTTP。请先让系统信任企业证书。核对地址后，点击 **从剪贴板读取令牌并连接**。GitLab 令牌需有目标项目的 API 权限，Gitea 需能读取用户、读写仓库和议题。可在 **管理** 中测试、更新或移除授权。

每个实例保存一个账号。macOS 使用 Git 的 `osxkeychain`，Windows 需要 Git Credential Manager。HTTPS 按域名、端口和路径前缀匹配，SSH 按域名匹配唯一实例。同域名有多个实例时请用 HTTPS。GitLab 支持多级群组。抓取和推送地址不一致时不启用平台操作。

CNB 可在 **托管平台** 中选择 **测试 CLI**。插件读取 CLI 的 JSON 输出。若手动绑定 `https://cnb.cool` 的令牌，将优先使用 [CNB OpenAPI](https://api.cnb.cool/)，移除授权后恢复使用 CLI。Node 或 CLI 路径改变后请重跑安装脚本。

面板支持同仓库请求。跨仓库请求和复杂评审请在平台网页处理。GitLab 和 Gitea 合并时会提交预期源分支 SHA。Gitee 和 CNB 在合并前重新读取源分支，服务端不保证锁定该 SHA。Gitea 和 CNB 用 WIP 标题前缀标记草稿。

按住 ⌘ 或 Ctrl 点击侧栏徽标可在浏览器打开请求。已合并、已关闭的记录只匹配相同提交。只有 GitHub 支持通过远程机器读取徽标。点击 **变更 → 议题** 或运行 `herdr-app do mod.open --name issues` 可浏览和管理议题。GitHub 支持选择仓库和 Projects 视图，其他平台跟随当前本地仓库。

## Git 与 AI

在 **插件设置 → Git 与 AI** 中选择全局或具体项目，也可通过 **项目设置 → Git 与 AI → 配置** 直接进入该仓库的设置。每项单独保存，选 **跟随全局** 即可取消该项覆盖。设置保存在本机，按主仓库路径区分。切换到其他电脑后需要重新选择。

插件检测本机的 `codex`、`agy`、`claude`、`pi` 和 `omp`。安装并登录后，点击 **重新检测** 即可刷新。模型来自 CLI 返回的目录，账号实际权限以生成结果为准。常规模型列表缓存 10 分钟，OMP 按项目读取 `enabledModels`，生成时使用 `--thinking off --no-title`。检测过程不生成文案，插件也不会在所选 CLI 失效时改用其他 CLI。

自动命名只处理本布局创建的本地随机分支。手动命名、切换分支、已有上游或本地已记录同名远端分支时会跳过。命名失败会保留随机名称，不会自动推送。

插件从工作目录匹配的 Codex 或 Claude Code 本地会话中读取首条任务，最多取 800 个字符，过滤后在临时目录调用所选 CLI。手动点击 **AI 生成** 时，插件会将暂存区或相对远端基线的已提交差异交给相应的 CLI，最多取 16,000 个字符。基础过滤无法保证清除所有敏感信息。生成的提交信息和 PR 文案可编辑，提交或发布需手动确认。

### 冲突解决

在 **Git 与 AI → 冲突解决** 单独选 Agent 和模型。遇到本地冲突，在 **变更** 面板点击 **AI 解决冲突**。对已打开的 PR 或 MR，可在详情中查看冲突文件。平台没有提供冲突状态时，使用 **检查合并冲突**。本地预览需要支持 `git merge-tree --write-tree` 的 Git 版本。

Agent 在对应工作区的新终端中运行，沿用该 CLI 的权限。它可以编辑、暂存并完成本地 Git 操作。处理 PR 时会先核对源分支、提交和目标分支，在干净的源分支合入已获取的目标提交。跨仓库请求不启动自动修复。任务指令要求不推送，实际权限由 CLI 控制。检查结果后自行推送，再刷新 PR。

若操作仍暂停，冲突全部解决后可点 **继续**，或点 **中止…** 并二次确认。中止可能丢弃本次冲突处理的修改。

## 开发验证

在仓库根目录运行以下命令。Windows 可将 `python3` 替换为 `py -3`。Node.js 用于运行 JavaScript 测试。

```sh
python3 -B -m unittest discover -s tests
node tests/actions.mjs
node tests/ai-picker.mjs
node tests/cleanup.mjs
node tests/pacing.mjs
node tests/paths.mjs
node tests/watchers.mjs
```

修改插件源码后重新运行安装脚本。打包已提交的版本可用 `git archive --format=zip --prefix=herdr-orca/ -o Herdr-Orca-Portable.zip HEAD`。
