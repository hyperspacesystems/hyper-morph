// The merge laws on seeds 1 to 300 of the structure fuzz generator. The
// seeds on which a law does not hold today are listed in
// test/corpus/known-failures.json. The list must match exactly: a new failing
// seed is a regression, and a listed seed that now passes must be removed, so
// the list only ever shrinks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runs, failingSeeds } from "./lib/merge-laws.js";

const known = JSON.parse(
  readFileSync(
    new URL("../corpus/known-failures.json", import.meta.url),
    "utf8",
  ),
).laws;
// MERGE_LAWS_SEEDS is one seed ("238") or a range ("1-300").
const parts = (process.env.MERGE_LAWS_SEEDS || "1-300").split("-").map(Number);
const [from, to] = parts.length === 1 ? [parts[0], parts[0]] : parts;
if (
  parts.length > 2 ||
  !Number.isInteger(from) ||
  !Number.isInteger(to) ||
  from < 1 ||
  from > to
)
  throw new Error("MERGE_LAWS_SEEDS must be a seed or a range such as 1-300");
const inRange = (seeds) => (seeds || []).filter((s) => s >= from && s <= to);

test("merge laws: every listed run exists", () => {
  const keys = new Set(runs.map((r) => r.key));
  for (const key of Object.keys(known))
    assert.ok(keys.has(key), "no such run: " + key);
});

for (const run of runs)
  test("merge law: " + run.key, async () => {
    const failing = await failingSeeds(run, from, to);
    assert.deepEqual(
      failing,
      inRange(known[run.key]),
      "seeds " +
        from +
        " to " +
        to +
        ": failing seeds differ from the list in test/corpus/known-failures.json",
    );
  });
