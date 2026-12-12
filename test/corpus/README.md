# The merge corpus

350 small HTML pages ("bases"), each with 6 edited versions and one expected result for two of the edits applied together. `harness.mjs` runs every base through the engine in nine ways (a clean tab, a tab with its own edit, the same edit on both sides, every ordered pair of edits, the pairs again with ids, with indentation removed and with the sides mirrored, and a second exchange between two tabs): about 55,800 merge cases. Each case gets flags, such as `cons-lost` when words, elements or attribute values are missing from the result.

The corpus takes about 21 minutes in one process, so it is not part of `npm test`. Run it in three shards and judge the three files together:

```bash
node test/corpus/harness.mjs --shard 1/3 --quiet --out /tmp/corpus-1.jsonl
node test/corpus/harness.mjs --shard 2/3 --quiet --out /tmp/corpus-2.jsonl
node test/corpus/harness.mjs --shard 3/3 --quiet --out /tmp/corpus-3.jsonl
node test/corpus/compare.mjs /tmp/corpus-1.jsonl /tmp/corpus-2.jsonl /tmp/corpus-3.jsonl --budget
```

- `cases/seat-N/batch-NN.txt`: the bases. Seat 1 holds documents and rich text, seat 2 collections of similar items, seat 3 forms and stateful controls, seat 4 app screens and component trees, seat 5 edge cases and hostile inputs.
- `baseline/all-cases-flags.jsonl.gz`: the flags of every case on version 1.7.1. `compare.mjs` prints each flag's count before and after, with the cases fixed and the cases newly flagged.
- `budget.json`: the highest count allowed for each flag, and for cases with a conflict. `--budget` exits 1 when a count is over its budget and 2 when the runs do not cover every base. After a change that lowers the counts, `--write-budget` lowers the budgets to the new counts. A budget never goes up.
- `reproductions.json` and `known-failures.json`: small hand-written cases with their expected result, and the list of the ones that still fail. `test/node/reproductions.test.js` and `test/node/merge-laws.test.js` read them. A listed failure that starts to pass fails its test until its name is removed from the list.

Each case also records the engine's own result check (`report.check`, see `docs/api.md`): `check` is `"ok"` or the list of failures, and four flags follow from it. `check-fired`: the check failed. `check-fired-silent`: it failed on a case with no conflict and no silent pick, so a person would never have heard about it. `check-false-alarm`: it failed on a case whose result matched the author's expected result, or on a clean, local-only or echo case with none of the runner's own difference flags. `check-missed`: the runner's own count (`cons-lost` or `cons-extra`) found a problem on a case with no conflict and no silent pick, and the check did not fire; the runner counts after apply and the check before, and they split words differently, so some misses are correct, and the budget for it is a ceiling. A decision with a `detail` (`single-value`, `one-of-many`, `kept-beside-rebuild`, `delete-beats-bulk-change`) is a silent pick the engine recorded: for `check-fired-silent` and `check-missed` it counts like a conflict. `HM_CHECK=off` runs every case with the check off, to time it.

To look at one case: `node test/corpus/harness.mjs test/corpus/cases/seat-2 --show <base> pair default <edit-a> <edit-b>` prints the three inputs, the result, the expected result and the conflicts.

## The batch file format

```
=== base: <slug, unique inside the seat>
context: <one sentence: what page or app this is>
tags: <comma-separated tags>

--- before
<the HTML snippet>

--- edit: <slug, unique inside the base>
kind: <one or more edit kinds, comma-separated>
actor: <user | app | agent | editor>
note: <one sentence: what happened>
---
<the full HTML snippet after this edit>

--- both: <edit-slug-a> + <edit-slug-b>
<the HTML snippet with both edits applied>
```
