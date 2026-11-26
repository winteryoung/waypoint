# 工作记忆：remove-statusquo

## 改后事实

- 模板节序：`目标` → `待决策` → `实现思路` → `范围` → `决策` → `对外契约` → `后续待办`；`> 工作流状态` 在 `> 记忆` 下方隔一个空行（用户加的，R4 修正）。
- `global/close.ts`：`sectionsCleared` 找 `## 待决策` / `## 后续待办`；`sectionBody` 的节尾正则 `/^#{2,3}\s/` 未改，`##` 节可正常截断；失败文案同步为 `##`。
- `global/status.ts`、`global/index.ts` 只认 `> 工作流状态` 文本，未改。
- `global/plan-sediment.md` 第 1 步改为找 `## 待决策` / `## 后续待办`。
- `global/plan-conventions.md` memory 条目：现状类事实写 memory、不写进 plan；需要人拍板的仍落 `## 待决策`。

## 改动清单

- `global/templates/plan.md`、`global/plan-conventions.md`、`global/close.ts`、`global/close.test.ts`、`global/index.test.ts`、`global/status.test.ts`、`global/plan-conventions.test.ts`、`global/plan-sediment.md`、`AGENTS.md`、`docs/backlog.md`。
- 用户在开工后把 `global/conventions.test.ts` 改名为 `global/plan-conventions.test.ts`（git 里是 `D` + `??`）；本任务沿用新名，并在 `AGENTS.md`、plan、测试内部引用处统一。

## 模板契约测试（plan-conventions.test.ts）

- 保留原断言：约定「各节职责」标题 == 模板标题，顺序一致。
- 新增三条直接读 `templates/plan.md`：节序恰为七节且无 `## 现状`；记忆行下方隔一空行是状态行、`locateStatus` 读到 `<当前节点名>`；`sectionsCleared(template)` 为真。

## 复核结论（子代理，只读）

- 严重 0；中 2（改名未进落点 + 模板缺端到端校验）已修；轻 4/5/6/8 已修。
- 轻 3 已按用户决定修掉：`> 记忆` 与 `> 工作流状态` 之间加一个空行，各成一块引用；模板测试相应改为断言「记忆行 → 空行 → 状态行」。
- 轻 7 已改：memory 规则补「需要人据此拍板时仍落 `## 待决策`」。

## 验证

- `npm test`：5 个文件、65 个用例全绿（原 61 + 新增 4：模板节序/状态行位置/两节清空、状态行紧跟记忆行）。
- 全仓已无 `### 待决策` / `### 后续待办` 的读取点。

## 备注

- `docs/plan`、`docs/memory` 仍未入库（`??`），关闭前需先提交；`global/plan-conventions.test.ts` 也是未跟踪，提交时用 `git add -A` 让 git 识别为重命名。
