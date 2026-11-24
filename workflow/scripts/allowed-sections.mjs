/**
 * todo 的合法 `##` 区块（单一来源）。
 *
 * 名字逐字匹配；改这里之前先读 task-workflow.md §4.1 与 §7.3。
 * `precheck` 与 `doc-lint` 都从这里取，避免白名单各写一份。
 */
export const TODO_SECTIONS = ["待决策", "批次", "任务级验收", "后续待办"];

// Reason: 只有「后续待办」强制存在；其余三块沿旧行为（缺了不报），避免本批顺手扩大改动面。
export const REQUIRED_TODO_SECTIONS = ["后续待办"];
