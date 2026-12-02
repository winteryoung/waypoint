# Working memory: workspace

## Research 2026-12-02

- CPB 的全部代码只有两处：`global/compact-maturity.ts`（纯计算与常量）与 `global/tui.tsx`（TUI 入口，注册 `prompt.footer` slot）。
- `global/tui.tsx:89-140`：`Plugin.define` 的 `setup` 无条件 `context.ui.slot({ append: "prompt.footer", render })`，关闭开关只需在 `setup` 里提前返回。
- `global/tui.tsx:92` 已把 `context.data` 转成 `TuiData`；`context.options` 在 `@opencode/plugin/dist/tui/context.d.ts` 的 `Context` 上是 `Readonly<Record<string, any>>`，与服务器侧 `ctx.options` 同源（`global/hooks.ts:192` 读 `ctx.options` 做 language），因此 `options.cpb` 两侧都可读。
- `package.json`：`exports["./tui"] = "./global/tui.tsx"`，`files` 含 `global`，子目录会随包发布；`scripts/install.mjs` 逐文件镜像 `global/`，会同步删除旧位置的残留文件。
- `bin/waypoint.mjs` 已有 `language` 子命令：查找 plugins entry（支持字符串与 `{ package, options }` 形式）、用 jsonc-parser 的 `modify/applyEdits` 写 `options.language`、原子写回；新增 `cpb` 子命令可复用 `findWaypoint` 与写回逻辑。
- 测试现状：`global/compact-maturity.test.ts` 从 `./compact-maturity.ts` 导入；没有针对 `tui.tsx` 的测试；`global/readme-tables.test.ts` 只校验 README 命令表与状态表，不涉及 CPB 小节；`bin/waypoint.test.mjs` 是 language 子命令的测试。
- README 的 CPB 文档是 `README.md:49-53`（`## Compaction payback (CPB)`），当前描述为默认可用。
- 服务端插件 `global/index.ts` 不引用 CPB 模块；CPB 不参与 hooks/context-budget。
- 现有配置入口先例：`~/.config/opencode/opencode.jsonc` 的 `plugins` 数组，entry 可为 `"opencode-waypoint"` 或 `{ "package": ..., "options": { "language": ... } }`。

## Decisions

- 2026-12-02：不做命令行子命令，用户不需要知道；开关只通过插件 entry 的 `options.cpb: true` 开启，文档写进 `docs/waypoint-design.md`。
- 2026-12-02：`compact-maturity*.ts` 与 `tui.tsx` 全部移入 `global/cpb/`，不留旧路径转导出；`package.json` 的 `./tui` 改指新入口。
- 2026-12-02：README 的 CPB 小节整段删除，不在 README 里保留开关说明。
