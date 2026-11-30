# Backlog

Changes outside the current task, to be discussed later; not promised and never part of any plan's scope.

- 全自动+消息通知模式。autopilot。
- 费用控制模块。
- sediment 有时候会给用户一个选项——不做，但要给理由。为什么要给理由，纪录到哪里去？
- plan 的 Touch points 应该只是建议：既不是下限（列出的不一定都要改），也不是上限（可能漏了必须改的文件）。那 code-review 的“越界改动”和“未实现的 touch point”两条判据该怎么定？
- 插件的约定（`global/prompts/`）经 `session.synthetic` 送达，模型读作“用户输入”而不是系统指令，人类可以直接覆盖它；但 `/plan-sediment` 把“不 add、不 commit”写成绝对禁令，人类说“替我提交”时模型只剩抗命一条路。插件约定该写成“默认如此、人类可当场废止”，还是绝对禁令？
