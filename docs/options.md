# Plugin options

All waypoint options live on the plugin entry in the OpenCode configuration: `plugins[]` → `{ "package": "opencode-waypoint", "options": { ... } }`. Every option is optional; missing or invalid values fall back to the default described below.

| Option | Values | Default | Invalid values |
|---|---|---|---|
| `language` | non-empty string naming any language the model supports | `"English"` | missing, blank, or not a string → English |
| `cpb` | boolean | off | anything other than the boolean `true`, including the string `"true"` → off |

## `language`

The assistant replies, and writes plan and memory body text, in the configured language. Headings, the `> Workflow status` line, code, commits, and documentation stay English. There is no locale detection: the value is used verbatim, so any language the model supports works. The `opencode-waypoint language` command documented in the README writes this option.

## `cpb`

Turns on the compaction payback badge in the TUI prompt footer. Only the boolean `true` enables it; a missing key or any other value leaves the badge off and registers no footer slot.

