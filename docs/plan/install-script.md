# 方案：安装脚本

> 记忆：`docs/memory/install-script.md`

## 现状

> 工作流状态：完成

### 待决策

<!-- 答完即删；结论进 `## 决策`，不构成真实岔路的直接删掉。 -->

- 无

### 后续待办

<!-- 本 Plan 之外、执行完再议；一行一条，用 - 不用 - [ ]；不承诺、不进范围。 -->

- 门禁命令（`/plan-gate`、`/impl-gate`）与节点 agent 提示词
- 用装好的插件真正跑一轮 `/plan-start` 自举（本轮只保证能装，跑不跑由人决定）

## 范围

<!-- 只写边界，不写理由：做 / 不做 / 落点。
     「不做」若是被否的真实备选，理由进 `## 决策`，这里只留结论或指针。
     落点是编码 agent 的边界：只改列出的文件，测试算实现的一部分。 -->

- 做：`node scripts/install.mjs` 把 `global/plugins/waypoint/` 镜像到 `~/.config/opencode/plugins/waypoint/`：同路径覆盖不同文件、删除目标里源没有的文件；`--target <目录>` 覆盖 opencode 配置目录（供临时目录测试）；幂等；只动这一个插件目录，不碰 `opencode.json` 与其他插件。
- 不做：不做 `--dry-run` / `--verify` / `--uninstall`；不装 `commands/`、`agents/`、`skills/`；不写安装清单 / 版本文件；不做 pwsh 或 bash 变体；不由 agent 自动运行（AGENTS.md 手动安装原则）。
- 落点：
  - `scripts/install.mjs` — 安装（镜像）实现
  - `scripts/install.test.mjs` — vitest 测试：临时目标目录下的首装、幂等、覆盖 + 删多余、错误目标；跑完清理
  - `package.json`（改）— 加 `"install:waypoint": "node scripts/install.mjs"`
  - `tsconfig.json`（改）— `allowJs` / `checkJs` / `noUnusedLocals`，include 加 `scripts/**/*.mjs`

## 决策

<!-- 只收有真实备选、选错有代价的岔路口；显然的范围外不进表。
     一条一行；被否选项写理由。决策即定论，回退另开一条决策。 -->

| # | 结论 | 理由 | 被否选项 |
|---|---|---|---|
| R1 | 安装脚本用 Node 实现：`scripts/install.mjs`，入口 `npm run install:waypoint` 或 `node scripts/install.mjs` | opencode 三平台都能跑；仓库已有 Node 与 vitest，测试直接用现成工具；不需要 pwsh 也能安装 | pwsh：Windows 专用，macOS / Linux 用户装不了，测试还得另写；双实现：两份要同步，维护成本翻倍 |
| R2 | 默认直接覆盖：目标目录归本插件独占，安装时覆盖不同文件并删除源里没有的文件；不备份、不要 `-Force` | 自举测试要求“跑一次就是仓库状态”；目标目录里的 `.bak` 残留也会被插件当文件加载；仓库本身可回滚 | 需 `-Force` 才覆盖：每次装要记得带开关，自举摩擦；备份后覆盖：插件目录留下 .bak 垃圾；只覆盖不删多余：旧文件名残留会被加载器当成插件 |
| R3 | 只做安装，不提供 `--dry-run` / `--verify` / `--uninstall` | 用户明确只要安装；漂移检查放在测试脚本里断言，卸载就是删目录，不值得多三个模式与对应测试 | 三种模式全带：范围膨胀、每种都要测；只带 `--verify`：仍是额外表面 |
| R4 | 目标 = `<target>/plugins/waypoint/`，`target` 默认 `~/.config/opencode`，可由 `--target` 覆盖；源路径相对脚本自身解析（`import.meta.url`），与当前工作目录无关 | `--target` 让测试在临时目录里跑，不碰真实全局目录；按脚本定位源，任意 cwd 都能装；opencode 自动发现插件目录，不需要改 `opencode.json` | 写死 `~/.config/opencode`：测试会污染真实环境；按 cwd 解析源：从别处运行就找不到源 |
| R5 | 测试用 vitest（JS）：`scripts/install.test.mjs` 在临时目录跑真安装，断言文件逐字节一致、幂等、覆盖与删除多余、无效目标报错；结束后删临时目录 | 仓库 `npm test` 已经是 vitest，`--passWithNoTests` 允许无测试；JS 测试直接调用安装脚本，不需要 pwsh / batch | Pester / `.ps1` 测试：与安装脚本语言不一致，还要额外装 Pester；不写测试：镜像逻辑有删文件，必须验证 |
| R6 | 主命令是 `node scripts/install.mjs`；`package.json` 只加 `install:waypoint` 别名，绝不叫 `install` | `install` 是 npm 生命周期名，`npm install` 会自动执行它，等于装依赖时静默往全局目录写插件，直接违反 AGENTS.md 的手动安装原则；别名只是让人在 `npm run` 列表里找得到 | 命名 `install`：`npm install` 会意外触发全局安装；只留 npm 入口：脚本本身不依赖 npm，多一层没必要 |
| R7 | 脚本用 `.mjs` + JSDoc 类型，`tsconfig` 开 `allowJs` / `checkJs` / `noUnusedLocals` 并 include `scripts/**/*.mjs` | 安装脚本要能任意 Node 直接跑，不依赖构建；JSDoc 让现有 tsc 顺带查类型与未使用变量（`destSet` 就是这样该被抓住的） | 改成 `.ts`：要么依赖 Node 22.18+ 的类型剥离，要么加构建步骤；用 `.js`：也能用，但 `.mjs` 不依赖最近的 package.json 是否为 module；不纳入 tsc：类型与未使用变量全靠人眼 |

## 对外契约

<!-- 按需节：不触碰对外形状就整节删掉。同一形状只在这里写一次。
     面 ∈ API / 页面 / 数据 / 外部资源 / 工具·CLI / 配置；兼容性 ∈ 兼容 / 新增 / 破坏。
     「破坏」行在「变更后」或「消费者」写迁移或回退去向。 -->

| 编号 | 面 | 变更前 | 变更后 | 消费者 | 兼容性 |
|---|---|---|---|---|---|
| C1 | 工具·CLI | 手动复制整个 `global/plugins/waypoint/` | `node scripts/install.mjs [--target <opencode 配置目录>]`（或 `npm run install:waypoint`）：把插件目录镜像到 `<target>/plugins/waypoint`，默认 `<target>` 为 `~/.config/opencode`；成功退出码 0，源缺失 / 目标不可写时非 0 且不半途留残局 | 使用者 / 自举测试 | 新增 |

## 验收

<!-- 收尾逐条核对；没有命令就写人工清单。 -->

- `node scripts/install.mjs --target <临时目录>` 后，`<临时目录>/plugins/waypoint/` 下四个文件与 `global/plugins/waypoint/` 逐字节一致。
- 同一条命令再跑一次：输出无写入（全部 unchanged），退出码 0，文件 mtime 不变。
- 在目标里改一个文件、再放一个源里没有的文件：重跑后改动被覆盖为源内容，多余文件被删。
- 源目录缺失、`--target` 指向一个已存在的文件、目标无写权限：非 0 退出并给出可读错误，不留下半个插件目录。
- 从仓库外的工作目录运行脚本：仍找到源、安装成功（源路径按脚本位置解析）。
- 安装不触碰 `opencode.json` 与 `<target>/plugins/` 下其他目录（测试用临时 target，天然隔离）。
- `npm test` 退出码 0，`scripts/install.test.mjs` 全部通过，临时目录已清理。
- `npx tsc --noEmit` 同时检查 `global/**/*.ts` 与 `scripts/**/*.mjs`（`checkJs` + `noUnusedLocals`），无类型与未使用变量报错。
- 本仓不新增插件副本；真实全局安装由人运行脚本完成，agent 不写 `~/.config/opencode/plugins/`。
