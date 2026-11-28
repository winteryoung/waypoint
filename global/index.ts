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
