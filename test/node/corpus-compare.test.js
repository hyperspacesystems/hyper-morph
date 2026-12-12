// test/corpus/compare.mjs judges a corpus run against the budget file. These
// tests run it on a two-base corpus written to a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const COMPARE = fileURLToPath(
  new URL("../corpus/compare.mjs", import.meta.url),
);
const row = (base, a, flags = [], conflicts = 0) => ({
  seat: "seat-1",
  base,
  ctype: "pair",
  identity: "default",
  a,
  b: "other",
  flags,
  conflicts,
});
const baselineRow = (r) => ({
  s: r.seat,
  base: r.base,
  c: r.ctype,
  i: r.identity,
  a: r.a,
  b: r.b,
  f: r.flags,
  k: r.conflicts,
});
const BEFORE = [
  row("one", "x", ["cons-extra"], 1),
  row("one", "y"),
  row("two", "x", ["cons-lost"]),
];

function compare(rows, budget, ...flags) {
  const dir = mkdtempSync(path.join(tmpdir(), "corpus-compare-"));
  const run = path.join(dir, "run.jsonl"),
    baseline = path.join(dir, "baseline.jsonl.gz"),
    budgetFile = path.join(dir, "budget.json");
  writeFileSync(run, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(
    baseline,
    gzipSync(
      BEFORE.map((r) => JSON.stringify(baselineRow(r))).join("\n") + "\n",
    ),
  );
  writeFileSync(budgetFile, JSON.stringify(budget));
  const res = spawnSync(
    process.execPath,
    [
      COMPARE,
      run,
      "--baseline-file",
      baseline,
      "--budget-file",
      budgetFile,
      ...flags,
    ],
    { encoding: "utf8" },
  );
  return {
    status: res.status,
    out: res.stdout,
    budget: JSON.parse(readFileSync(budgetFile, "utf8")),
  };
}
const budget = (flags, conflicts = 1) => ({
  bases: 2,
  conflicts,
  ignore: ["slow"],
  flags,
});

test("corpus budget: a run equal to the baseline is within a budget set from the baseline", () => {
  const r = compare(
    BEFORE,
    budget({ "cons-extra": 1, "cons-lost": 1 }),
    "--budget",
  );
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /within budget/);
});

test("corpus budget: one more flagged case than the budget allows fails the run", () => {
  const rows = [BEFORE[0], row("one", "y", ["cons-lost"]), BEFORE[2]];
  const r = compare(
    rows,
    budget({ "cons-extra": 1, "cons-lost": 1 }),
    "--budget",
  );
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /over budget: cons-lost: 2 is over the budget of 1/);
});

test("corpus budget: a flag the budget does not name has a budget of zero", () => {
  const rows = [BEFORE[0], row("one", "y", ["brand-new-flag"]), BEFORE[2]];
  const r = compare(
    rows,
    budget({ "cons-extra": 1, "cons-lost": 1 }),
    "--budget",
  );
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /over budget: brand-new-flag: 1 is over the budget of 0/);
});

test("corpus budget: more cases with a conflict than the budget allows fails the run", () => {
  const rows = [BEFORE[0], row("one", "y", [], 2), BEFORE[2]];
  const r = compare(
    rows,
    budget({ "cons-extra": 1, "cons-lost": 1 }),
    "--budget",
  );
  assert.equal(r.status, 1, r.out);
  assert.match(
    r.out,
    /over budget: cases with a conflict: 2 is over the budget of 1/,
  );
});

test("corpus budget: the timing flag is ignored", () => {
  const rows = [BEFORE[0], row("one", "y", ["slow"]), BEFORE[2]];
  const r = compare(
    rows,
    budget({ "cons-extra": 1, "cons-lost": 1 }),
    "--budget",
  );
  assert.equal(r.status, 0, r.out);
});

test("corpus budget: a run that misses a base cannot be judged", () => {
  const r = compare(
    BEFORE.slice(0, 2),
    budget({ "cons-extra": 1, "cons-lost": 1 }),
    "--budget",
  );
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /incomplete: the runs cover 1 of 2 bases/);
});

test("corpus budget: --write-budget lowers a budget to the run and never raises one", () => {
  const fixed = [BEFORE[0], BEFORE[1], row("two", "x")];
  const lowered = compare(
    fixed,
    budget({ "cons-extra": 5, "cons-lost": 1 }, 4),
    "--write-budget",
  );
  assert.equal(lowered.status, 0, lowered.out);
  assert.deepEqual(lowered.budget.flags, { "cons-extra": 1, "cons-lost": 0 });
  assert.equal(lowered.budget.conflicts, 1);
  const over = compare(
    BEFORE,
    budget({ "cons-extra": 1, "cons-lost": 0 }),
    "--write-budget",
  );
  assert.equal(over.status, 1, over.out);
  assert.deepEqual(over.budget.flags, { "cons-extra": 1, "cons-lost": 0 });
});

// The corpus runner must flag a merge that throws. The engine here is a module
// with no mergeDocument, so every merge throws. Fails if harness.mjs records a
// crashed case as a pass with no flags, which would read as a fix.
test("corpus runner: every case whose merge throws carries the crash flag", () => {
  const HARNESS = fileURLToPath(
    new URL("../corpus/harness.mjs", import.meta.url),
  );
  const dir = mkdtempSync(path.join(tmpdir(), "corpus-crash-"));
  const out = path.join(dir, "run.jsonl");
  const res = spawnSync(
    process.execPath,
    [
      HARNESS,
      "--shard",
      "1/3",
      "--limit",
      "1",
      "--modes",
      "clean,pair",
      "--quiet",
      "--out",
      out,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, HM_ENTRY: "test/node/lib/dom.js" },
    },
  );
  assert.equal(res.status, 0, res.stderr);
  const rows = readFileSync(out, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const judged = rows.filter((r) => r.status !== "invalid");
  assert.ok(judged.length > 0, "the runner judged no case");
  for (const r of judged)
    assert.ok(r.flags.includes("crash"), JSON.stringify(r).slice(0, 200));
});

test("corpus budget: a run missing a baseline case is incomplete, even when every base appears", () => {
  const r = compare(
    [BEFORE[0], BEFORE[2]],
    budget({ "cons-extra": 1, "cons-lost": 1 }),
    "--budget",
  );
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /1 baseline cases are missing/);
});

test("corpus budget: a new loss fails the run even when the total stays within budget", () => {
  const rows = [BEFORE[0], row("one", "y", ["cons-lost"]), row("two", "x")];
  const b = {
    ...budget({ "cons-extra": 1, "cons-lost": 1 }),
    noNew: ["cons-lost"],
  };
  const r = compare(rows, b, "--budget");
  assert.equal(r.status, 1, r.out);
  assert.match(
    r.out,
    /new cons-lost \(not in accepted\): seat-1\|one\|pair\|default\|y\|other/,
  );
  const ok = compare(
    rows,
    { ...b, accepted: { "seat-1|one|pair|default|y|other": "planned" } },
    "--budget",
  );
  assert.equal(ok.status, 0, ok.out);
});
