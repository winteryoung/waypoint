# 任务身份显式化

> 方案：`docs/plan/task-identity.md`（定稿 2026-11-25）
> 记忆：`docs/memory/task-identity.md` — 开工前读状态段；命令改动的实测与坑
> 状态：批次 B 完成 / 任务待收尾
> 下一步：跑任务级验收并 `/close-task`

## 待决策

- 无

## 批次

| 批 | 状态 |
|---|---|
| A 产出复核：`review-bundle` 任务必填 + reviewer 自己跑包 | 完成 |
| B 方案复核与收尾：`/plan-review`、`/close-task` 显式任务 + 规范 | 完成（复核打回已修） |

## 任务级验收

- 三个任务型命令都能从 `$1` 或当前上下文拿到任务，命令文件里不再用 `git status` 作为任务身份来源。
- `node workflow/scripts/review-bundle.mjs --root .` 无任务时退出非零并打印用法。
- `npx vitest run` 退出 0。
- `node workflow/scripts/plan-lint.mjs task-identity --root .` 退出 0。

## 后续待办

- 无
