// Runs one hand-written three-way case the way live sync does: the local
// document is the live page, captured as a separate tree the way ClayJS
// captures it, and remote arrives as a string. When base equals local (a
// clean tab), the capture stands in for the base, as ClayJS passes it, so the
// fast path can run.
import { parse, doc } from "../../node/lib/dom.js";
import { lockstepMap } from "../../lib/differential-observe.js";
import { mergeDocument } from "../../../src/index.js";

const page = (body) => doc(body, "");
const kinds = (report) =>
  (report.conflicts || [])
    .map((c) => c.kind + (c.detail ? ":" + c.detail : ""))
    .sort();

export async function merge(base, local, remote, options = {}) {
  const live = parse(page(local));
  const cap = parse(page(local));
  const lock = lockstepMap(cap.documentElement, live.documentElement);
  const report = await mergeDocument({
    live,
    base: base === local ? cap : page(base),
    local: { root: cap.documentElement, toLive: (n) => lock.get(n) || null },
    remote: page(remote),
    ...options,
  });
  return {
    body: live.body.innerHTML,
    conflicts: kinds(report),
    diverged: !!report.localDiverged,
    fastPathAttempted: (report.stats && report.stats.fastPathAttempted) || 0,
  };
}

// What the engine does with a case. A second-exchange case (round2) has two
// edits, a and c: tab 1 holds a and receives c, tab 2 holds c and receives a,
// then each tab receives the other's result.
export async function observe(c) {
  if (c.round2) {
    const m1 = await merge(c.base, c.a, c.c),
      m2 = await merge(c.base, c.c, c.a);
    const x2 = await merge(c.a, m2.body, m1.body),
      x1 = await merge(c.c, m1.body, m2.body);
    return {
      m1: m1.body,
      m2: m2.body,
      x2: x2.body,
      x1: x1.body,
      conflicts: {
        m1: m1.conflicts,
        m2: m2.conflicts,
        x2: x2.conflicts,
        x1: x1.conflicts,
      },
    };
  }
  if (c.shape === "clean") {
    // ClayJS merges a clean tab with fastPath on, so the case does too.
    const m = await merge(c.base, c.base, c.remote, { fastPath: true });
    return { ...m, fastPathMissed: m.fastPathAttempted !== 1 };
  }
  return merge(c.base, c.local, c.remote);
}

// Every way the observed result differs from the case's expect block. Only
// the fields the block names are checked.
export async function problems(c) {
  const e = c.expect || {};
  let got;
  try {
    got = await observe(c);
  } catch (err) {
    return ["threw: " + String(err && err.message)];
  }
  const out = [];
  const same = (label, actual, wanted) => {
    if (wanted === undefined) return;
    const a = JSON.stringify(actual),
      w = JSON.stringify(wanted);
    if (a !== w) out.push(label + ": got " + a + ", want " + w);
  };
  if (c.round2) {
    for (const k of ["m1", "m2", "x2", "x1"]) same(k, got[k], e.converged);
    for (const k of ["m1", "m2", "x2", "x1"])
      same(k + " conflicts", got.conflicts[k], e.x2conflicts);
  } else {
    same("body", got.body, e.body);
    same("conflicts", got.conflicts, e.conflicts);
    same("diverged", got.diverged, e.diverged);
    if (got.fastPathMissed) out.push("clean tab: fast path not attempted");
  }
  return out;
}
