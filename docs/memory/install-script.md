# 工作记忆：安装脚本

<!-- 工作记忆是 AI 的临时缓存，用来跨 session 保留执行中值得记住的东西。
      只写 Plan 里没有的东西。 -->

## 已核实的事实

- 本机 `pwsh` 7.6.10、`node` 24.21.0；仓库已有 devDependencies 与 vitest，但安装脚本不依赖它们。
- `~/.config/opencode/plugins/` 目前不存在；`~/.config/opencode/opencode.json` 只有 `mcp` 段，没有任何 `instructions`。
- 全局 `~/.config/opencode/commands/` 只剩 `review.md.bak-*`，`agents/` 为空，不存在 `plan-start.md`。
- 旧 `install.ps1`（f5f4b1e）已删除，可参考其风格：`[CmdletBinding()] param(...)`、`$ErrorActionPreference = "Stop"`、逐文件 `WriteAllText` + UTF-8 无 BOM、`-Uninstall` 只删与源一致的副本、漂移时 `-Force` 先备份。
- 旧脚本用 `-Target` 表示 opencode 配置目录（默认 `~/.config/opencode`），新脚本沿用这个概念：`--target`，安装到 `<target>/plugins/waypoint`。
- 2026-11-26 定稿：Node + vitest；只做安装（无 dry-run / verify / uninstall）；默认镜像覆盖并删多余；测试可以在 JS 里跑，不必用 pwsh。

## 坑

- 不要用 `Set-Content -Encoding utf8`（5.1 会带 BOM）；用 `[System.IO.File]::WriteAllText($p, $t, (New-Object System.Text.UTF8Encoding($false)))`。
- `git config core.autocrlf = true`；比较源与目标内容前统一换行，否则 Windows 检出会把每个文件都算成漂移。
- 插件目录是 Node/Bun 直接加载的 TS 目录，删除多余文件是必要的：旧文件名残留会被当成插件加载。
- AGENTS.md 手动安装原则：agent 不主动写全局配置；需要用户点头才运行脚本。
- `install` 是 npm 生命周期名（`preinstall` / `install` / `postinstall`），`npm install` 会自动跑根包的 `install` 脚本；因此入口叫 `install:waypoint`，不能叫 `install`。
- 实现：`scripts/install.mjs` 先比较源与目标（字节 + 文件集合），无差异直接 `unchanged`；有差异时整目录 stage 到 `<dest>.stage-*` / 旧目录挪到 `<dest>.old-*`，再换位，失败恢复，成功删旧目录。报告路径统一转 `/`。
- 测试：`scripts/install.test.mjs` 9 条（首装、幂等 + mtime 不变、漂移恢复 + 删多余、不碰 opencode.json / 兄弟目录、任意 cwd、target 是文件、plugins 被文件占、源缺失、未知参数）；`npm test` 与 `npx tsc --noEmit` 均通过。
- 2026-11-26：真实全局目录未写，等用户手动跑 `node scripts/install.mjs`。
- 2026-11-26 复核意见：删掉 `install.mjs` 里未使用的 `destSet`；`npm test` / `tsc` 复跑通过。
- 2026-11-26：`tsconfig.json` 开 `allowJs` / `checkJs` / `noUnusedLocals`，include 加 `scripts/**/*.mjs`；JS 用 JSDoc 标注（`@param` / `@returns` / `@type`），`npx tsc --noEmit` 覆盖脚本，`destSet` 这类未使用变量会被抓。
- 2026-11-26 新规则：`rules.md` 增加“Git 提交由人做，AI 不自行 commit/push”；本轮改动因此没有提交，保持工作区状态等用户提交。之前两次由 AI 提交的 commit（`fd7da39`、`a133cc6`）已存在，用户未要求回退。
- 2026-11-26 收尾：人说完成。`npm run test` 9 passed；用户手动跑 `npm run install:waypoint` 安装到 `~/.config/opencode/plugins/waypoint/`（4 文件），装进去的 `rules.md` 已含 Git 提交规则。Plan 状态写 `完成`；工作区改动仍待用户提交。
