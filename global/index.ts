import { Plugin } from "@opencode/plugin";
import {
  CLOSE_COMMAND,
  CODE_COMMAND,
  CODE_REVIEW_COMMAND,
  PLAN_REVIEW_COMMAND,
  SEDIMENT_COMMAND,
  START_COMMAND,
  closeTask,
  codeReviewTask,
  codeTask,
  makeCommand,
  planReviewTask,
  sedimentTask,
} from "./commands.ts";
import { PLUGIN_ID, StopError, handleCommandFailure } from "./errors.ts";
import {
  registerCompactionHook,
  registerContextHook,
  startMarkerCleanupWatch,
} from "./hooks.ts";
import { registerMessageTool } from "./message-tool.ts";
import { startTask } from "./tasks.ts";

/**
 * waypoint：工作流起点、方案复核、编码、实现复核、沉淀与收尾。
 *
 * `/plan-start [task]` 只在当前会话执行：
 * 1. 从调用会话解析项目根，确保 `docs/plan/<task>.md` 与 `docs/memory/<task>.md` 存在；
 * 2. 按 sessionID 写入激活标记；
 * 3. 以 synthetic 消息交接，要求当前会话实际读取两份文件并报告 `> 工作流状态`。
 *
 * 只有 `/plan-start` 接收任务参数；其余命令只从 `active/<sessionID>` 取当前任务，
 * 传任何非空文本都报错并指向 `/plan-start`。
 *
 * `/plan-review` 认 `方案讨论` 与 `方案复核中`：前者启动时只把状态行写成
 * `方案复核中`，其余字节不动；放行后把 `plan-review.md` 的复核协议交给当前会话，
 * 由模型起只读子代理复核方案；结论确定后由主代理用 `waypoint_message` 的
 * `plan-review.result` 上报，插件写入 `方案复核通过`。
 *
 * `/plan-sediment` 复用同一条任务定位规则：只认 `实现复核通过`，
 * 把 `plan-sediment.md` 的沉淀清单交给模型；沉淀由人提交，命令不写任何文件。
 *
 * `/code [--auto-review]` 认 `方案复核通过` 与 `执行中`：前者启动时只把状态行写成
 * `执行中`，其余字节不动；放行后把 `code.md` 的交接交给当前会话，由模型起子代理
 * 完成编码与测试。`--auto-review` 额外拼接 `code-auto-review.md`，要求子代理结束时
 * 用 `waypoint_message` 上报结果。
 *
 * `/code-review` 认 `执行中` 与 `实现复核中`：前者启动时只把状态行写成
 * `实现复核中`，其余字节不动；放行后把 `code-review.md` 的复核协议交给当前会话，
 * 由模型起只读子代理复核实现；结论确定后由主代理用 `waypoint_message` 的
 * `code-review.result` 上报，插件写入 `实现复核通过`。
 *
 * `/plan-close` 只认 `知识已沉淀`，不交给模型：由代码校验两节、工作区与入库
 * 状态后删除任务文件并提交，成功用 synthetic 报告，失败直接抛错。
 *
 * `waypoint_message` 工具按 `topic` 交给插件处理器，或把信封转发给父会话；
 * `auto-review.result` 在工具调用内复用既有实现复核门禁推进状态，
 * `plan-review.result` / `code-review.result` 的 `pass` 由插件原子写入通过态。
 *
 * `context` hook 只按会话标记决定可见性：本会话有标记时注入 plan 约定并保留工具；
 * 本会话无、父会话有标记时只保留工具；两边都无时从本次请求删除
 * `waypoint_message`；父会话查询或父标记读取失败时保留工具（fail open）。
 * 约定、命令提示词与 plan / memory 模板随插件安装，运行时从插件目录的
 * `prompts/` 与 `templates/` 读取；`message-tool-schema.json` 留在插件目录根部。
 *
 * 四个交接命令（`/plan-review`、`/code`、`/code-review`、`/plan-sediment`）在交接前
 * 先压缩主会话历史：写一次性标记 → `compact({ delivery: "queue" })` → 以 `queue`
 * 交接。`compaction` hook 命中未过期标记时用插件按 plan 拼的摘要代替模型摘要；
 * 未命中、过期或任何一步失败都回落默认摘要。`/plan-start` 不压缩，仍透传投递方式。
 */

export { StopError, handleCommandFailure };
export {
  closeTask,
  codeReviewTask,
  codeTask,
  planReviewTask,
  sedimentTask,
  registerCompactionHook,
  registerContextHook,
  startMarkerCleanupWatch,
};

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    await ctx.command.transform((editor) => {
      editor.add(
        makeCommand(
          ctx,
          START_COMMAND,
          "加载 plan 约定，准备任务的 plan 与 memory，并交给当前会话读取与报告状态",
          startTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          PLAN_REVIEW_COMMAND,
          // 与 prompts/plan-review.md 首行一致，由 index.test.ts 绑定。
          "方案复核",
          planReviewTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          CODE_COMMAND,
          "校验处于方案复核通过或执行中，把编码与测试交给当前会话；前者把状态推进到执行中",
          codeTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          CODE_REVIEW_COMMAND,
          // 与 prompts/code-review.md 首行一致，由 index.test.ts 绑定。
          "实现复核",
          codeReviewTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          SEDIMENT_COMMAND,
          "校验任务已实现复核通过，把沉淀清单交给当前会话；沉淀由人提交",
          sedimentTask,
        ),
      );
      editor.add(
        makeCommand(
          ctx,
          CLOSE_COMMAND,
          "校验任务已沉淀，由代码删除 plan 与 memory 并提交，不交给模型",
          closeTask,
        ),
      );
    });

    await registerMessageTool(ctx);

    await registerContextHook(ctx);
    await registerCompactionHook(ctx);

    return startMarkerCleanupWatch(ctx);
  },
});
