# 方案复核：状态与上报

下面的约定定义方案复核的状态与上报；判据、报告格式与修复流程以主提示词为准，这里不重复。

## 状态值

- 复核中：`方案复核中`
- 通过：`方案复核通过`
- 复核期间保持 `方案复核中`；通过由插件按上报写入 `方案复核通过`，不手改状态行。

## 上报

- topic：`plan-review.result`
- payload：`{ "task": "<task>", "conclusion": "pass" | "fail" }`
  - 通过：`{ "task": "<task>", "conclusion": "pass" }`
  - 不通过：`{ "task": "<task>", "conclusion": "fail" }`
- 用 `waypoint_message` 上报，不要传 `to`。工具报错就停下报告，不要手改状态行。
- 已是 `方案复核通过` 时重复上报 `pass` 幂等成功。

## 约束

- 不要手改 plan 的 `> 工作流状态` 行。
- 不要 `git add`、`git commit`、`git push`。
