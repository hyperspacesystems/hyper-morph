#!/usr/bin/env node
// compare.mjs: flag counts of corpus runs against the 1.7.1 baseline, and against the budget.
//   node test/corpus/compare.mjs <run.jsonl>... [--list <flag>] [--budget] [--write-budget]
//     [--baseline-file <path>] [--budget-file <path>]
// --budget exits 1 when a flag count or the conflict count is over its budget, or when a case
// newly carries a flag the budget lists under noNew (a loss or a crash) and the case is not in
// the budget's accepted list. It exits 2 when a run file is missing or the runs do not cover
// every baseline case (ping rows excepted: they vanish as clean tabs settle).
// --write-budget lowers each budget to the count of this run.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const args = process.argv.slice(2);
const flag = (k, d) => {
  const i = args.indexOf(k);
  if (i < 0) return d;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const has = (k) => {
  const i = args.indexOf(k);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const listFlag = flag("--list", null);
const baselineFile = flag(
  "--baseline-file",
  here("./baseline/all-cases-flags.jsonl.gz"),
);
const budgetFile = flag("--budget-file", here("./budget.json"));
const checkBudget = has("--budget");
const writeBudget = has("--write-budget");
if (!args.length) {
  console.error("no run files");
  process.exit(2);
}

const key = (s, base, c, i, a, b) => [s, base, c, i, a, b || ""].join("|");
const mine = new Map();
for (const file of args) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    console.log("incomplete: run file missing: " + file);
    process.exit(2);
  }
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    const r = JSON.parse(l);
    mine.set(key(r.seat, r.base, r.ctype, r.identity, r.a, r.b), r);
  }
}
const before = new Map();
let missing = 0;
for (const l of gunzipSync(readFileSync(baselineFile))
  .toString("utf8")
  .split("\n")) {
  if (!l.trim()) continue;
  const r = JSON.parse(l);
  const k = key(r.s, r.base, r.c, r.i, r.a, r.b);
  if (mine.has(k)) before.set(k, r);
  else if (r.c !== "ping") missing++;
}

const count = new Map();
const bump = (f, col) => {
  if (!count.has(f)) count.set(f, [0, 0, 0, 0]);
  count.get(f)[col]++;
};
const bases = new Set();
let conflictsBefore = 0,
  conflictsAfter = 0;
const listed = [];
const newCases = [];
for (const [k, r] of mine) {
  bases.add(r.seat + "|" + r.base);
  if (r.conflicts) conflictsAfter++;
  const b = before.get(k);
  if (b && b.k) conflictsBefore++;
  const bf = new Set(b ? b.f : []),
    mf = new Set(r.flags);
  for (const f of bf) {
    bump(f, 0);
    if (!mf.has(f)) {
      bump(f, 2);
      if (f === listFlag) listed.push("fixed " + k);
    }
  }
  for (const f of mf) {
    bump(f, 1);
    if (!bf.has(f)) {
      bump(f, 3);
      newCases.push([f, k]);
      if (f === listFlag) listed.push("NEW   " + k);
    }
  }
}
console.log(
  "bases: " +
    bases.size +
    "   cases: " +
    mine.size +
    " (" +
    before.size +
    " also in the baseline)   cases with a conflict: " +
    conflictsBefore +
    " -> " +
    conflictsAfter,
);
console.log("flag".padEnd(30) + "before  after  fixed  new");
for (const [f, c] of [...count].sort())
  console.log(
    f.padEnd(30) +
      String(c[0]).padStart(6) +
      String(c[1]).padStart(7) +
      String(c[2]).padStart(7) +
      String(c[3]).padStart(5),
  );
for (const l of listed) console.log(l);

if (checkBudget || writeBudget) {
  const budget = JSON.parse(readFileSync(budgetFile, "utf8"));
  if (bases.size !== budget.bases) {
    console.log(
      "incomplete: the runs cover " +
        bases.size +
        " of " +
        budget.bases +
        " bases, so the budget cannot be judged",
    );
    process.exit(2);
  }
  if (missing) {
    console.log(
      "incomplete: " +
        missing +
        " baseline cases are missing from the runs, so the budget cannot be judged",
    );
    process.exit(2);
  }
  const ignore = new Set(budget.ignore);
  const over = [];
  const noNew = new Set(budget.noNew || []);
  const accepted = budget.accepted || {};
  for (const [f, k] of newCases)
    if (noNew.has(f) && !(k in accepted))
      over.push("new " + f + " (not in accepted): " + k);
  if (conflictsAfter > budget.conflicts)
    over.push(
      "cases with a conflict: " +
        conflictsAfter +
        " is over the budget of " +
        budget.conflicts,
    );
  for (const [f, c] of [...count].sort()) {
    if (ignore.has(f)) continue;
    const max = budget.flags[f] || 0;
    if (c[1] > max)
      over.push(f + ": " + c[1] + " is over the budget of " + max);
  }
  for (const l of over) console.log("over budget: " + l);
  if (over.length) process.exit(1);
  console.log("within budget");
  if (writeBudget) {
    budget.conflicts = Math.min(budget.conflicts, conflictsAfter);
    for (const f of Object.keys(budget.flags))
      budget.flags[f] = Math.min(
        budget.flags[f],
        count.has(f) ? count.get(f)[1] : 0,
      );
    writeFileSync(budgetFile, JSON.stringify(budget, null, 1) + "\n");
    console.log("budget lowered to this run: " + budgetFile);
  }
}
