# Herdr Orca

为 [Herdr Desktop](https://herdr.dev/) 提供 [Orca](https://github.com/stablyai/orca) 风格的中文工作区。左侧按项目展开 Git worktree，右侧查看差异、提交、推送和合并 PR。每个任务可以用独立的工作目录和分支。

> 原作 [VladTemp27/herdr-orca](https://github.com/VladTemp27/herdr-orca) · 直接上游 [ybbapp/herdr-orca](https://github.com/ybbapp/herdr-orca)（基于 [`976f6a7`](https://github.com/ybbapp/herdr-orca/commit/976f6a7442385b34708afb03c5046cd9e410e57e)）· 中文增强版由 [formycity](https://github.com/formycity) 独立维护。

## 安装

安装 Git 和 Python 3.9 或更高版本。首次启动 Herdr，等默认布局出现后退出。[下载并解压源码](https://github.com/formycity/herdr-orca/archive/refs/heads/main.zip)，在 `install.py` 所在目录运行对应命令。

| 系统 | 安装或更新 | 添加项目 | 新建工作区 |
| --- | --- | --- | --- |
| macOS | `python3 install.py` | ⌘⇧N | ⌘N |
| Windows PowerShell | `py -3 .\install.py` | Ctrl+Shift+N | Ctrl+N |
| Linux | `python3 install.py` | Ctrl+Shift+N | Ctrl+N |

重新打开 Herdr，在命令面板中切换到 `orca`。原布局保留，随时可以切回 `main`。安装脚本会备份同名文件，并按本机环境配置插件路径。

已在 macOS 上实测。Windows 路径和快捷键通过模拟测试，Windows 和 Linux 桌面尚未真机验证。

## 从新任务到合并

点击左侧 **项目** 旁的 **+** 添加本地仓库，再点击**仓库名旁的 +**，确认基分支、分支名和 Agent 后创建工作区。保留随机分支名时，插件会根据首条任务生成英文分支名，工作目录名保持不变。

在右侧 **变更** 面板查看差异、暂存并提交。首次推送选择 **发布分支**，同步后创建 PR 或 MR。点击左侧徽标可查看进度，从 **变更** 面板可以打开请求并确认合并。

合并后选择 **删除工作区**，插件会同时清理本地分支。**Git 已忽略的文件（包括被忽略的 `.env`）会随工作区一起删除。** 如果无法确认合并、合并后有新提交，或仍有未提交的修改或未被忽略的未跟踪文件，插件会保留工作区和分支。主工作区和远端分支不会被删除。

在 **插件设置 → CLI 启动参数** 中，从 **设置范围** 选择全局或具体项目，再设置默认 CLI。新工作区会预选它，标签栏的 **+** 菜单也会将它置顶。展开各 CLI 可设置模型、推理强度、权限和附加参数。

Codex CLI 0.134.0 起，选择推理强度后首次启动会在 `CODEX_HOME`（默认 `~/.codex`）创建 `herdr-orca-effort-<档位>.config.toml`，只写入推理强度。插件不会修改 `config.toml`。如果已指定其他 `--profile`、同名文件内容不同或配置文件无法创建，插件沿用 `-c`，此时 Codex 可能显示弃用警告。

打开顶部 **插件设置 → Git 与 AI**，可以为提交信息、PR 文案和分支命名分别选择 CLI 和模型，也可以单独关闭。默认使用 Codex，支持 Antigravity、Claude Code、Pi 和 OMP。切到 **当前项目** 即可覆盖全局选择，同一仓库的工作区共用设置。生成会将首条任务或代码差异交给所选 CLI，可能消耗对应账号的额度。

## 连接托管平台

普通 Git 拉取和推送沿用已有的 SSH 或 HTTPS 凭据。要使用 PR、MR 和议题，在 **变更** 面板点击分支下方的平台名称或 **托管平台**。

| 平台 | 连接方式 |
| --- | --- |
| GitHub.com | 安装 GitHub CLI，运行 `gh auth login`。 |
| GitLab、Gitea、Gitee | 填写实例地址，用个人访问令牌连接。GitLab 和 Gitea 支持自建实例。 |
| 腾讯 CNB | 安装 `@cnbcool/cnb-cli`，运行 `cnb login` 后安装或更新插件。也可使用访问令牌。 |

[配置、数据范围与回滚](docs/guide.md) · [上游布局设计](RECIPE.md) · [Apache-2.0](LICENSE) · [版权声明](NOTICE) · [第三方致谢](THIRD_PARTY.md)
