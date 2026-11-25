# agent-workflow 接入手册

这是个人用的全局工作流：流程文档、模板、检查器只有这一份；消费仓不复制流程文件。

## 前置

- Windows + PowerShell 7（`pwsh`）
- Node.js 20+
- OpenCode 已可用

## 安装（每台机器一次）

```powershell
git clone https://github.com/winteryoung/agent-workflow D:\code\agent-workflow
pwsh -File D:\code\agent-workflow\install.ps1
```

`install.ps1` 做四件事：

1. 复制 3 个 command 到 `~/.config/opencode/commands/`；
2. 复制 3 个 agent 到 `~/.config/opencode/agents/`；
3. 把 `instructions` 指向 `D:/code/agent-workflow/workflow/core.md`；
4. 写 `.workflow-installed.json`，记录本次装的哈希。

它不建目录联接、不接管全局目录；个人 command / agent 可以共存。

验证：

```powershell
node -e "const fs=require('fs'),p=require('path');const f=p.join(process.env.USERPROFILE,'.config/opencode/opencode.json');console.log(JSON.parse(fs.readFileSync(f,'utf8')).instructions)"
```

新开一个会话，问它"流程核第一条是什么"，能答出 todo 读取顺序即生效。

## 新仓使用：什么都不用放

在任意仓开新会话即可：`core.md` 由全局 `instructions` 加载。仓里只需要：

```
AGENTS.md             项目事实与本仓门禁（不放流程规则）
docs/plan/<task>.md   需要时建
docs/memory/<task>.md 任务记忆
todo-<task>.md        任务入口
```

`AGENTS.md` 写项目事实与门禁即可；例如没有自动门禁时写"无自动门禁，见人工清单"。

## 升级

```powershell
git -C D:\code\agent-workflow pull
pwsh -File D:\code\agent-workflow\install.ps1
```

- 命令/agent 由 core 更新时直接覆盖；
- 你本地改过的同名文件（哈希既不是当前 core 版，也不是上次安装版）会拒绝覆盖；确认后加 `-Force`，会先备份；
- `instructions` 会重写成当前仓路径。

## 卸载

```powershell
pwsh -File D:\code\agent-workflow\install.ps1 -Uninstall
```

只删与 core 一致（或与上次安装一致）的 6 个副本、manifest 和 instructions 行；个人文件保留。

## 目录

```
README.md            本手册
workflow/            流程文档、core.md、模板、检查器与测试、评分卡
global/agents/       执行者与复核者（安装时复制到全局）
global/commands/     三个日常命令（安装时复制到全局）
.opencode/commands/  reader-test（只在 core 仓可用）
install.ps1          安装 / 升级 / 卸载
package.json         检查器测试依赖（vitest）
```

## 限制

- `core.md` 与命令副本里的路径是绝对路径（`D:/code/agent-workflow`）：命令副本由 `install.ps1` 重写，`core.md` 需要手工改；换机器建议 clone 到同一路径。
- `reader-test` 只在 core 仓；消费仓没有 `/reader-test`。
- 消费仓的 `npm test` 需要本机 PostgreSQL + Redis；core 仓的 `npm test` 只跑检查器测试。
- 流程本体改完要跑读者测试（core 仓的 `/reader-test`），评分卡是 `workflow/reader-test-card.md`。

## 故障排查

| 现象 | 检查 |
|---|---|
| 会话没加载流程核 | `opencode.json` 的 `instructions` 是否指向存在的 `workflow/core.md` |
| 命令列表没有 `/review` | 全局 `commands/` 是否有 3 个副本；重跑 install |
| 升级时提示文件被本地改过 | 确认改动是否要保留；不要就 `-Force`，要保留就手工合并 |
| `install.ps1` 拒绝执行 | 同名文件被本地改过；确认后加 `-Force`（会先备份），或手工合并 |
