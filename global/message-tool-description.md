向 waypoint 插件发送结构化消息。
topic 为 `<topic>` 时上报编码结果，payload 为 {status: "ok" | "fail", task}。
topic 为 `<planReview>` 或 `<codeReview>` 时上报复核结论，payload 为 {task, conclusion: "pass" | "fail"}；pass 只在对应复核态写入通过态，已是目标通过态时幂等；fail 不改状态。
to 缺省或为 `<plugin>` 时交给插件处理；to 为 `<parent>` 时把消息转发给父会话。
