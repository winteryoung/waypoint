# 方案：move-plugin-folder

> 记忆：`docs/memory/move-plugin-folder.md`

## 目标

把插件源码从 `global/plugins/waypoint/` 压平到 `global/`，安装产物仍是 `~/.config/opencode/plugins/waypoint`。

## 现状

> 工作流状态：知识已沉淀

### 待决策

- 无

### 后续待办

- 无

## 实现思路

用 `git mv` 一次性把 13 个文件（11 个顶层文件加 `templates/` 下两份）搬到 `global/`，保留历史，也避免「删旧建新」被看成重写。插件自身一行内容都不用改：它靠 `import.meta.url` 取同目录读约定、提示词和模板，压平后这些相对关系原样成立。所以这次改的只是「仓库里源码放在哪」，不是「插件怎么工作」。

真正要动的是仓库里的路径记录。`install.mjs` 的 `SOURCE` 指到 `global`，注释和 USAGE 里的源路径描述同步，否则脚本输出的安装信息会指向一个不存在的目录。`install.test.mjs` 的 `SOURCE` 跟着改；它的用例都围绕「源目录镜像到 `<target>/plugins/waypoint`」，路径改对后语义不变，无需新增用例。`AGENTS.md` 里两处 `global/plugins/waypoint/...` 去掉中间两层。

安装目标 `plugins/waypoint` 保持不动，这是 opencode 加载插件的位置，与仓库布局无关。插件文件内容零改动，因此已经装到 `~/.config/opencode/plugins/waypoint` 的副本不受影响，本任务不重装。

最后删掉 `docs/backlog.md` 里这一条，让待办与事实一致。

## 范围

- 不做：不改插件的运行逻辑、约定、提示词与模板内容；不改安装目标的布局与 CLI 行为；不重装或修改已安装的 `~/.config/opencode/plugins/waypoint`；不动 backlog 里的其它条目。
- 落点：
  - `global/index.ts`、`global/status.ts`、`global/close.ts` — 从 `global/plugins/waypoint/` 原样移动，内容不变
  - `global/index.test.ts`、`global/status.test.ts`、`global/close.test.ts`、`global/conventions.test.ts` — 同上
  - `global/plan-conventions.md`、`global/plan-start.md`、`global/plan-sediment.md` — 同上
  - `global/templates/plan.md`、`global/templates/memory.md` — 同上
  - `scripts/install.mjs` — `SOURCE` 改为仓库根的 `global`；注释与 USAGE 中的源路径同步
  - `scripts/install.test.mjs` — `SOURCE` 改为仓库根的 `global`
  - `AGENTS.md` — 两处源码路径去掉 `plugins/waypoint` 两层
  - `docs/backlog.md` — 删除本条待办
  - `docs/plan/move-plugin-folder.md`、`docs/memory/move-plugin-folder.md` — 任务文件自身

## 决策

| # | 结论 | 理由 | 被否选项 |
|---|---|---|---|
| R1 | 目标布局是 `global/*`（压平两层），不是 `global/waypoint/*` | `global/` 就是本仓库唯一的插件源，再多一层目录没有信息量；安装目标由 `install.mjs` 拼出，与源码层级无关 | `global/waypoint/`：只去掉一层，仍保留与本任务要消除的嵌套同类的结构 |
