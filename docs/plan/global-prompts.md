# 方案：global-prompts

> 记忆：`docs/memory/global-prompts.md`

> 工作流状态：方案讨论

## 目标

把模型可见文案从 `global/` 根迁进 `global/prompts/`，并把「文案放独立文件、代码只读取填充」写成仓库原则。

## 待决策

- code-review 或者 code 阶段加入对文件和函数大小的控制。现在 index.ts 太大了。函数也经常写得很大。

## 实现思路

总览：按功能分目录，`prompts/` 放模型可见文案，`templates/` 留文档骨架。其余 7 个提示词迁入 `prompts/`，`index.ts` 的读取路径统一带 `prompts/` 前缀；`message-tool-description.md` 同步迁移。`AGENTS.md` 增加「模型可见文案」一条。

## 范围

**不做**

| # | 内容 |
|---|---|
| 1 | 不按节点分目录 |
| 2 | 不移动 TS 实现与测试的位置 |
| 3 | 不改 `templates/` 里的 plan/memory 骨架 |

**落点**

| 路径 | 做什么 |
|---|---|
| `global/prompts/plan-start.md` | 从 `global/` 根迁入 |
| `global/prompts/plan-review.md` | 从 `global/` 根迁入 |
| `global/prompts/code.md` | 从 `global/` 根迁入 |
| `global/prompts/code-review.md` | 从 `global/` 根迁入 |
| `global/prompts/plan-sediment.md` | 从 `global/` 根迁入 |
| `global/prompts/code-auto-review.md` | 从 `global/` 根迁入 |
| `global/prompts/message-tool-description.md` | 从 `global/` 根迁入 |
| `global/index.ts` | 读取路径加 `prompts/` 前缀 |
| `global/index.test.ts` | 提示词路径同步 |
| `scripts/install.test.mjs` | 安装后的文件位置断言同步 |
| `docs/waypoint-design.md` | 路径说明同步 |
| `AGENTS.md` | 新增「模型可见文案」原则 |

## 后续待办

- 无
