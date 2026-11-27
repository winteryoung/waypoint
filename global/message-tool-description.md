向 waypoint 插件发送结构化消息。
topic 为 `<topic>` 时上报编码结果，payload 为 {status: "ok" | "fail", task}。
to 缺省或为 `<plugin>` 时交给插件处理；to 为 `<parent>` 时把消息转发给父会话。
