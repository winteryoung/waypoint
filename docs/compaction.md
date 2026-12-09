# Context compaction at handoff

> Why a long OpenCode session keeps getting more expensive, what waypoint's handoff compaction does about it, and what the session database says it is worth. Mechanism: §1 below. Numbers are a 2026-12-01 snapshot, recomputable from §4.

## 1. Mechanism

Every API call re-sends the whole transcript, so the prompt at turn `i` is everything written so far. Starting at `c0` and adding `g` per turn, `N` turns send `N*c0 + g*N*(N-1)/2` prompt tokens — quadratic in phase length. Caching makes the re-read prefix cheap but leaves the cumulative bill quadratic.

Compaction runs before every phase handoff, with exceptions. `/code` compacts only when it starts coding straight from plan discussion (`Discussing`), the one entry whose session has not been compacted yet; from `Plan review`, `Plan approved` or `Implementing` it keeps the session, because the plan review already compacted it or an implementation is in progress. The full implementation review keeps the session that holds the implementation context; `/plan-sediment` hands off the round's last one, so nothing downstream inherits its smaller context. That leaves the `/plan-start` reset, `/plan-review`, `/code-review --fast`, and `/code` from `Discussing`; `/plan-close` has no handoff. A session with no messages yet has nothing to compact, so waypoint skips the compaction and its marker for that handoff. Order: one-shot marker (two minutes), queue the compaction, send the handoff. A failure never blocks the handoff; the `compaction` hook has no inbox `inputID`, so it identifies its own compaction only by that marker plus `ended` / `failed` cleanup, and if another compaction takes the marker window the default summarizer is used.

The summary is assembled from `global/prompts/handoff-summary.md` — task, status, command, plan/memory paths, plan `## Goal` verbatim. No model call, constant size. Plan and memory are the only state that crosses a handoff, so the old transcript is redundant and anything unwritten there is lost by design. Compaction resets the prefix cache, so tokens fall more than money.

## 2. Measurement

- **Source**: `~/.local/share/opencode/opencode.db`; `session_v2` for session metadata, `session_message` for `type`, `seq`, `time_created`, JSON `data`.
- **Turn**: prompt = `tokens.input + tokens.cache.read`; cost = `data.cost` (whole turn); output = `tokens.output + tokens.reasoning`. Turns without `cost` are skipped.
- **Round / stage**: a round runs from a synthetic `# Task files are ready` / `# 任务文件已准备` message to the next one in the session, or its end; a turn's stage is its latest handoff header (`# Plan review` / `# 方案复核`, `# Start coding` / `# 开始编码`, `# Implementation review` / `# 实现复核`, `# Capture knowledge` / `# 沉淀`, …).
- **Boundary and sample**: commit `9940fb1` at 2026-11-28T23:35:21+08:00 = `1795880121000` ms (`<` before, `>=` after); main sessions (`parent_id is null`) whose `directory` matches `D:/code/waypoint` case-insensitively, excluding the analysis session; control project `D:/code/elec-water-bill`; every turn ran `deepseek-flash`; `p90` is nearest-rank.

## 3. Results

### Overall
| Metric | Before | After | Change |
|---|---|---|---|
| Rounds | 20 | 23 | — |
| Assistant turns | 2,201 | 2,206 | — |
| Prompt tokens | 285.7M | 134.3M | −53.0% |
| Cost (USD) | 2.735 | 1.747 | −36.1% |
| Prompt tokens per round | 14.3M | 5.8M | −59.1% |
| Cost per round | $0.137 | $0.076 | −44.5% |
| Cost per turn | $0.00124 | $0.00079 | −36.3% |
| Complete rounds | 13 | 19 | — |
| Turns per complete round (median) | 124 | 78 | — |
| Prompt per complete round (median) | 16.4M | 3.4M | about a fifth |

Same turn counts make the totals comparable at model-call level; the windows hold different numbers of rounds, hence the per-round rows. The per-turn and complete-round rows separate shorter rounds from cheaper turns.

### Per turn and price
| Metric | Before | After | Change |
|---|---|---|---|
| Median prompt | 102,872 | 43,895 | −57.3% |
| p90 prompt | 251,523 | 130,260 | −48.2% |
| Max prompt | 520,427 | 305,197 | −41.4% |
| Share of turns over 100k | 51.9% | 16.0% | — |
| Share of turns over 160k | 29.1% | 5.7% | — |
| Prompt tokens per turn | 129,805 | 60,879 | −53.1% |
| Cache hit rate | 98.1% | 97.3% | — |
| Cost per million prompt tokens | $0.00957 | $0.01301 | +35.9% |

Median halved, tail moved from "most turns huge" to "a few huge". Cost per turn = context × unit price: `0.469 × 1.359 = 0.638` (−36%). The uncached share rose 1.92% → 2.65% (+38%, against cache reads ~50× cheaper), lifting the prompt side ~18%; output per 1,000 prompt tokens rose 6.26 → 10.18 (+63%), about two thirds of the unit-price rise. Judge by cost per turn/round, not the per-million ratio.

### By stage (median prompt per turn)
| Stage | Before | After | Change | Turns before / after |
|---|---|---|---|---|
| Discussing | 83,067 | 55,701 | −32.9% | 1,150 / 794 |
| Plan review | 103,147 | 61,523 | −40.4% | 547 / 469 |
| Coding | 144,351 | 40,658 | −71.8% | 134 / 153 |
| Implementation review | 148,325 | 40,818 | −72.5% | 169 / 390 |
| Knowledge capture | 167,641 | 25,362 | −84.9% | 201 / 400 |

The drop grows with stage position: later phases inherit more history, so they save more.

### Compaction
| Metric | Value |
|---|---|
| Compactions in the after-window | 87 (3.8 per round) |
| Waypoint summary / default fallback / failed | 83 / 1 / 3 |
| Completed compactions | 84 |
| Prompt of the first turn after a completed compaction | median 15,908, max 38,355 |
| Prompt of the last turn before it | median 37,123 |
| Completed compactions whose next turn exceeded 60k | 0 |

After a cut the context is ~16k, not "old plus summary"; the summary is a few hundred tokens. Failures never blocked a handoff; those phases started unsummarised.

**Controls and attribution.** One-round sessions (no cross-round inheritance): 16 → 15 sessions, 1,702 → 1,753 turns, median prompt 89,274 → 50,360 (−43.6%). Another project, `elec-water-bill`: 4 → 23 rounds, 648 → 2,249 turns, median 179,106 → 65,104 (−63.7%). The after-window also added diff-scoped review reading (boundary commit), fast plan/implementation reviews, the shared review-conclusion prompt, `/code` in the current session and plan/memory reuse; −53% / −36% is that bundle. Directly attributable to compaction: reset size (16k vs 37k), the per-stage pattern, the cache/price trade-off. The exact split needs a compaction-off A/B window that does not exist.

**Global.** 156 compactions across all projects: 150 waypoint summaries, 3 default fallbacks, 3 failures (~2%), none blocking.

## 4. Reproducing

```sql
-- turns
select session_id,time_created,json_extract(data,'$.tokens.input')+json_extract(data,'$.tokens.cache.read') as prompt,json_extract(data,'$.tokens.output')+json_extract(data,'$.tokens.reasoning') as output,json_extract(data,'$.cost') as cost from session_message where type='assistant' and json_extract(data,'$.cost')>0;
-- round boundaries
select session_id,seq,time_created,json_extract(data,'$.text') as text from session_message where type='synthetic' and (json_extract(data,'$.text') like '# Task files are ready%' or json_extract(data,'$.text') like '# 任务文件已准备%');
-- compactions
select session_id,time_created,json_extract(data,'$.status') as status,json_extract(data,'$.summary') as summary from session_message where type='compaction';
```

Assign each turn to the latest round and stage before it. Aggregate per window; take medians and nearest-rank percentiles; cache hit `sum(cache.read)/sum(input+cache.read)`; cost per million prompt `sum(cost)/(sum(prompt)/1e6)`; output per 1,000 prompt `1000*sum(output)/sum(prompt)`. Prices from regressing `cost` on `input`, `cache.read`, `output+reasoning`: $0.15, $0.003, $0.60 per million, same in both windows.

## 5. Limits

Historical, not randomised; no compaction-off control. One machine, one user, one model; dollar figures age with the price table, and cost includes output, so the per-million figure moves for two reasons. The sample is small and round boundaries are synthetic: 20/23 rounds, 13/19 complete; a restart or lost handoff can merge or split a round. The snapshot ages — re-run §4.
