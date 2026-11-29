# waypoint

[English](README.md)

Waypoint 是一个 OpenCode 插件，把一项任务变成有门禁的工作流：讨论、复盘方案、编码、复核实现、沉淀知识、关闭。每一步都是一条命令，每个状态都写在任务的 plan 文件里，门禁不匹配就拒绝执行。

## 为什么不只用提示词

提示词告诉模型下一步做什么；工作流还得知道**任务现在在哪一步**，并拒绝跳步。Waypoint 把这个状态放在 plan 文件的一行里（`> Workflow status: …`），每条命令执行前先检查，只有对应阶段上报结论后才推进。新会话、另一个 agent、手改 plan 的人，看到的都是同一个状态。

结果不是「指望模型记住流程」，而是「流程是下一步动作的前置条件」。

## 适用场景

- 值得先写方案、再让独立复核过一遍才动手编码的任务。
- 希望实现复核对照方案的落点与对外契约来做的改动。
- 希望方案、复核记录与任务沉淀以纯 Markdown 留在 git 里的仓库。
- 希望较弱模型在不确定时停下、而不是自由发挥的场景：所有门禁都是失败即停。

## 不适用场景

- 一行修复或一次性试验；工作流的成本高于改动本身。
- 没有 git 仓库，或 `docs/plan`、`docs/memory` 无法提交的项目。
- OpenCode 之外的宿主。Waypoint 是 OpenCode 插件，没有其他 agent 的适配层。

## 安装

**二选一**。两条都装会在插件目录里留下两份副本（见名字映射一节）。

### Option A: npm (recommended)

```sh
opencode plugin add opencode-waypoint
```

卸载：

```sh
opencode plugin remove opencode-waypoint
```

### Option B: clone and run the installer

```sh
git clone https://github.com/winteryoung/waypoint.git
cd waypoint
node scripts/install.mjs
```

安装脚本把插件镜像到 `~/.config/opencode/plugins/opencode-waypoint`：覆盖有变化的文件、删除源里已不存在的文件，并保持原子换位（安装失败时保留原目录）。它会打印写入与删除的文件清单。

卸载就是删掉这个目录：

```sh
rm -rf ~/.config/opencode/plugins/opencode-waypoint
```

Windows PowerShell：

```powershell
Remove-Item -Recurse -Force "$HOME\.config\opencode\plugins\opencode-waypoint"
```

## Names

| What | Name |
|---|---|
| npm 包 | `opencode-waypoint` |
| 插件 id | `waypoint` |
| GitHub 仓库 | `waypoint` |
| 插件目录（安装脚本） | `~/.config/opencode/plugins/opencode-waypoint` |

唯一有效的安装命令是 `opencode plugin add opencode-waypoint`。**不要**运行 `opencode plugin add waypoint`：npm 上的 `waypoint` 属于别人。

## Commands

### Commands

| Command | What it does |
|---|---|
| `plan-start` | 创建或读取 `docs/plan/<task>.md` 与 `docs/memory/<task>.md`，把任务钉在当前会话，并把约定交给模型。任务名是唯一参数。 |
| `plan-review` | 从 `Discussing` 进入方案复核，把复核协议交给会话。`--fast` 是单轮、不启子代理的快复核。 |
| `code` | 从 `Plan approved` 进入编码（状态推进到 `Implementing`），把编码与测试交给子代理。`--auto-review` 在子代理上报成功后自动进入实现复核；`--auto-fast-review` 用快复核。 |
| `code-review` | 从 `Implementing` 进入实现复核（状态推进到 `Implementation review`），把复核协议交给会话。`--fast` 走快复核。 |
| `plan-sediment` | 从 `Implementation approved` 进入沉淀：处置待办、扫描可沉淀知识、写入沉淀并推进状态。 |
| `plan-close` | 从 `Knowledge captured` 进入删除：用 `git rm` 删掉 plan 与 memory 并提交。全部由代码完成。 |

只有 `plan-start` 接收任务参数。其余命令只取当前会话的激活任务，非空文本报错并指回 `/plan-start`。

## Workflow states

### Workflow states

| Status | How it starts | Next step |
|---|---|---|
| `Discussing` | `/plan-start` 创建任务 | `/plan-review` |
| `Plan review` | `/plan-review` 或 `/plan-review --fast` 启动 | 复核通过后写入 `Plan approved`，否则重跑复核 |
| `Plan approved` | `plan-review.result` 的 `pass` 写入 | `/code` |
| `Implementing` | `/code` 启动；`--auto-review` / `--auto-fast-review` 在编码子代理上报成功后进入实现复核 | `/code-review` |
| `Implementation review` | `/code-review` 或 `/code-review --fast` 启动，或自动复核收到 `ok` 上报 | 复核通过后写入 `Implementation approved`，否则重跑复核 |
| `Implementation approved` | `code-review.result` 的 `pass` 写入 | `/plan-sediment` |
| `Knowledge captured` | 沉淀收尾由提示词写入 | `/plan-close` |

顺序固定。命令的门禁与当前状态不匹配就停下，并给出下一步该运行的命令；命令自己不手改状态。

## 从零到第一次状态推进

先装好插件，然后在项目目录里执行：

```sh
cd /path/to/your-project
git init                # 项目还不是仓库时才需要
opencode                # 在项目里启动 OpenCode
```

在 OpenCode 会话里输入：

```
/plan-start hello-waypoint
```

Waypoint 会创建 `docs/plan/hello-waypoint.md` 与 `docs/memory/hello-waypoint.md`，plan 的状态行是 `Discussing`。描述任务、回答 `## Open decisions` 里的问题，并填好 `## Requirements` 与 `## Approach`。

然后运行：

```
/plan-review
```

复核进行时状态行变成 `Plan review`，通过后变成 `Plan approved`。这就是你可以观察到的第一次状态推进。想从 shell 核对：

```sh
grep "Workflow status" docs/plan/hello-waypoint.md
```

方案通过后的下一条命令是 `/code`。

## Model compatibility

Waypoint 只在 DeepSeek 上开发与测试过；其余模型未验证。代码不绑定任何模型：插件只依赖命令、子代理与结构化工具调用（`waypoint_message`）。模型处理不好时，最坏结果是门禁停住或上报没到，而不是静默写错状态。

## Limitations

- 只支持 OpenCode，没有其他宿主的适配层。
- 每个会话只有一个激活任务；另一个任务请开另一个会话。
- `plan-close` 要求工作区干净，且 plan/memory 已入库；删除提交由它完成。
- plan 与 memory 固定在 `docs/plan/` 与 `docs/memory/`；本仓库为自身任务忽略这两个目录，在你的项目里它们是普通文件，需要提交。
- 状态值在首次发布前改为英文；不为旧中文值提供兼容层。
- 自动复核依赖编码子代理调用 `waypoint_message`；调用不了就自己运行 `/code-review`。
- 快复核是单轮，且故意不对仓库做事实核验；需要核验时用完整复核。

## License

MIT，见 [LICENSE](LICENSE)。
