# 工作记忆：move-plugin-folder

## 源码清单（`global/plugins/waypoint/`，共 13 个文件）

- 顶层 11 个：`close.ts`、`close.test.ts`、`conventions.test.ts`、`index.ts`、`index.test.ts`、`plan-conventions.md`、`plan-sediment.md`、`plan-start.md`、`status.ts`、`status.test.ts`
- `templates/` 2 个：`plan.md`、`memory.md`

## 路径引用位置

- `scripts/install.mjs:18` — `SOURCE = path.join(HERE, "..", "global", "plugins", "waypoint")`
- `scripts/install.mjs:2,6,23` — 注释与 USAGE 里的源路径文字（第 6 行是安装目标 `~/.config/opencode/plugins/waypoint`，不改）
- `scripts/install.test.mjs:10` — `SOURCE = path.join(REPO, "global", "plugins", "waypoint")`
- `AGENTS.md:23` — 同句出现两处路径
- `tsconfig.json:18` — `include: ["global/**/*.ts", "scripts/**/*.mjs"]`，压平后仍覆盖，无需改
- `docs/backlog.md:8` — 本任务来源条目

## 已确认的行为

- `install.mjs:96` — 安装目标是 `path.join(target, "plugins", "waypoint")`，与源码布局无关，保持不动。
- `install.test.mjs:173-184`「源目录缺失」用例：把 `install.mjs` 复制到临时 `scripts/` 后运行，依赖 `../global` 不存在；压平后依然成立。
- 插件运行时从 `index.ts` 同目录读 `plan-conventions.md` / 提示词 / `templates/`，相对关系不变，`.ts`、`.md` 内容零改动。
- 已安装副本在 `~/.config/opencode/plugins/waypoint`，与仓库布局无关；内容不变所以无需重装。

## 执行记录

- 搬移用 `git mv`，12 个文件全部被 git 识别为 rename（`R  global/plugins/waypoint/... -> global/...`），历史连续；空目录 `global/plugins` 已删除。
- `scripts/install.mjs` 改 3 处：`SOURCE`、文件头注释、USAGE 源路径。安装目标 `plugins/waypoint` 与默认 target 未动。
- 验证：`npm test` 5 个文件 61 个用例全过；`npx tsc -p .` 无报错。
- 全局已安装副本未重装（内容零改动）。
