# 精简 code-reviewer 的思考量

> 方案：无 plan（阈值未达）
> 记忆：`docs/memory/review-effort.md` — 开工前读判据与实测
> 状态：批次 A 完成 / 任务待收尾
> 下一步：处置 `precheck` 无 plan 的后续待办，再收尾

## 待决策

- 无

## 批次

| 批 | 状态 |
|---|---|
| A 精简 reviewer 定义与命令，默认批次短报告 | 完成 |

## 任务级验收

- 批次复核默认不读 §14.1、不通读全库；通过时按短模板输出。
- 同模型复跑批 B diff：墙钟与 reasoning token 明显低于 234.7s / 43,096。
- `npx vitest run` 退出 0；todo 区块与 memory 指针手工检查通过。
- 已知工具缺口：`precheck` 对“无 plan”任务仍要求 `docs/plan/<task>.md`，与本任务模板矛盾；见 `## 后续待办`。

## 后续待办

- `precheck` 对无 plan 任务误报缺 plan；另开小任务修，或让 precheck 认“无 plan，阈值未达”。
