Send a structured message to the waypoint plugin.
When topic is `<topic>`, report a coding result with payload {status: "ok" | "fail", task}.
When topic is `<planReview>` or `<codeReview>`, report a review conclusion with payload {task, conclusion: "pass" | "fail"}; pass writes the passed state only from the matching reviewing state and is idempotent at the target state; fail changes no status.
When to is omitted or `<plugin>`, the plugin handles it; when to is `<parent>`, the message is forwarded to the parent session.
