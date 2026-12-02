# Plugin options

All waypoint options live on the plugin entry in the OpenCode configuration: `plugins[]` → `{ "package": "opencode-waypoint", "options": { ... } }`. Every option is optional; missing or invalid values fall back to the default described below.

| Option | Values | Default | Invalid values |
|---|---|---|---|
| `language` | non-empty string naming any language the model supports | `"English"` | missing, blank, or not a string → English |
| `cpb` | boolean | off | anything other than the boolean `true`, including the string `"true"` → off |
| `contextCheckpoint` | positive integer token count | `50000` | missing, zero, negative, fractional, or not a number → `50000` |

## `language`

The assistant replies, and writes plan and memory body text, in the configured language. Headings, the `> Workflow status` line, code, commits, and documentation stay English. There is no locale detection: the value is used verbatim, so any language the model supports works. The `opencode-waypoint language` command documented in the README writes this option.

## `cpb`

Turns on the compaction payback badge in the TUI prompt footer. Only the boolean `true` enables it; a missing key or any other value leaves the badge off and registers no footer slot.

## `contextCheckpoint`

The threshold, in prompt tokens, for a context checkpoint. The count is the previous request's prompt — uncached input plus cache reads — and it is an absolute number, not a fraction of the model window. When it reaches the threshold, the main session of an active task gets one instruction to stop starting new research, write its conclusions into the task's memory, and report what it has and what it would investigate next; the human decides whether to continue. The instruction appears once per context segment, and a compaction starts a new segment.

A model whose window is smaller than the threshold never reaches it; raise or lower the value for the model you use. There is no separate switch to turn the checkpoint off.
