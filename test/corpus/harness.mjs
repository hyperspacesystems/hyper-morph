#!/usr/bin/env node
// harness.mjs: run the merge corpus (test/corpus/cases) through the engine with the counterexample oracle plus extra checks.
//   node test/corpus/harness.mjs --out results.jsonl [--shard i/n] [--limit N] [--batch batch-NN.txt] [--modes clean,pair,...] [<seat-dir>...]
//   node test/corpus/harness.mjs <seat-dir> --show <base-slug> <ctype> <identity> <editA> [editB]
// With no seat folder it runs every seat. --shard i/n keeps every n-th base, so n runs cover the corpus once.
// With no --out, on a test box, the rows go to $TESTBOX_OUT/corpus-shard-<i>-of-<n>.jsonl.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseBatch } from "./lib/corpus-format.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HM = process.env.HM || path.resolve(HERE, "../..");
const imp = (p) => import(pathToFileURL(path.join(HM, p)).href);
// HM_ENTRY may name the built bundle (dist/hyper-morph.min.js), a plain
// script that defines the global HyperMorph rather than a module.
const loadEntry = async (p) => {
  const m = await imp(p);
  if (Object.keys(m).length) return m;
  const src = readFileSync(path.join(HM, p), "utf8");
  return new Function(src + "\nreturn HyperMorph;")();
};
const E = await loadEntry(process.env.HM_ENTRY || "src/index.js");
const { judge, invalid } = await imp("test/counterexamples/lib/oracle.js");
const { normalize, serialize } = await imp(
  "test/counterexamples/lib/runner.js",
);
const { parse, doc } = await imp("test/node/lib/dom.js");
const { lockstepMap } = await imp("test/lib/differential-observe.js");

// HM_CHECK=off runs every case with the engine's result check switched off, to time it.
const CHECK_OFF = process.env.HM_CHECK === "off";
const CHECK_OFF_OPTIONS = { pass: { check: false } };
// A decision with one of these details is a silent pick the engine recorded:
// for the check-fired-silent and check-missed flags it counts like a conflict.
const SILENT_PICKS = new Set([
  "single-value",
  "one-of-many",
  "kept-beside-rebuild",
  "delete-beats-bulk-change",
]);
const silentPicks = (report) =>
  (report.decisions || []).filter((d) => SILENT_PICKS.has(d.detail));
/** The engine's result check on one case: its verdict, and the check-fired flags. */
function recordCheck(rec, report) {
  const ck = report.check;
  if (!ck) return;
  rec.check = ck.ok
    ? "ok"
    : ck.failures.map((f) => f.kind + ":" + f.what + ":" + f.count);
  rec.checkMs = +ck.ms.toFixed(2);
  if (ck.ok) return;
  rec.flags.push("check-fired");
  if (!rec.conflicts && !rec.picks) rec.flags.push("check-fired-silent");
}
// The runner's own difference flags: a clean, local-only or echo case with
// none of them came out right, so the check firing on it is a false alarm.
const DIFFERS = new Set([
  "cons-lost",
  "cons-extra",
  "cons-soft",
  "clean-content-differs",
  "clean-structure-differs",
  "clean-whitespace-differs",
  "clean-diverged",
  "local-content-changed",
  "local-whitespace-changed",
  "echo-not-identical",
  "echo-whitespace-differs",
  "echo-conflict",
]);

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
const outFile = flag("--out", null);
const limit = Number(flag("--limit", 0));
const MODES = new Set(
  flag(
    "--modes",
    "clean,cleanclay,local,echo,pair,pairclay,round2,pairtight,pairmirror",
  ).split(","),
);
const [shardIndex, shardCount] = flag("--shard", "1/1").split("/").map(Number);
const outPath =
  outFile ||
  (process.env.TESTBOX_OUT
    ? path.join(
        process.env.TESTBOX_OUT,
        "corpus-shard-" + shardIndex + "-of-" + shardCount + ".jsonl",
      )
    : null);
const showAt = args.indexOf("--show");
const show = showAt >= 0 ? args.splice(showAt).slice(1) : null;
const quiet = has("--quiet");
const onlyBatch = flag("--batch", null);
const CASES = path.join(HERE, "cases");
const dirs = args.length
  ? args
  : readdirSync(CASES)
      .filter((d) => /^seat-\d+$/.test(d))
      .sort()
      .map((d) => path.join(CASES, d));

function loadBases() {
  const out = [];
  for (const dir of dirs) {
    const seat = path.basename(dir);
    for (const f of readdirSync(dir)
      .filter(
        (f) => /^batch-\d+\.txt$/.test(f) && (!onlyBatch || f === onlyBatch),
      )
      .sort()) {
      const { bases } = parseBatch(readFileSync(path.join(dir, f), "utf8"), f);
      for (const b of bases) {
        if (!b.before || !b.before.html.trim()) continue;
        b.seat = seat;
        b.tags = (b.meta.tags || "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
        b.edits = b.edits.filter((e) => e.html && e.html.trim());
        for (const e of b.edits)
          e.kinds = (e.meta.kind || "")
            .split(",")
            .map((k) => k.trim())
            .filter(Boolean);
        out.push(b);
      }
    }
  }
  return out;
}

const whole = (html) =>
  /^\s*<(!doctype|html)/i.test(html) ? html : doc(html, "");
const RAW = new Set(["pre", "textarea", "script", "style"]);
// HTML boolean attributes mean the same thing however they are spelled:
// checked, checked="" and checked="checked" are one state.
const BOOLEAN_ATTRS = new Set(
  "allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert ismap itemscope loop multiple muted nomodule novalidate open playsinline readonly required reversed selected".split(
    " ",
  ),
);
const attrValue = (a) => (BOOLEAN_ATTRS.has(a.name) ? "" : a.value);
const WORD = /[\p{L}\p{N}]+(?:[.,:'’\/-][\p{L}\p{N}]+)*/gu;
// Prose attributes hold words, and a data attribute holding a JSON object
// or array holds its leaves: key order and spacing are not content.
const PROSE = new Set(["alt", "title", "aria-label", "placeholder"]);
function jsonOf(name, v) {
  if (!name.startsWith("data-") || name === "data-id") return undefined;
  const t = v.trim();
  if (t[0] !== "{" && t[0] !== "[") return undefined;
  try {
    const x = JSON.parse(t);
    return x && typeof x === "object" ? x : undefined;
  } catch {
    return undefined;
  }
}
/** The keys one attribute value counts as. */
function attrKeys(tag, name, v) {
  if (PROSE.has(name))
    return (v.match(WORD) || []).map(
      (w) => "a:" + tag + "[" + name + "~" + w + "]",
    );
  const j = jsonOf(name, v);
  if (j === undefined) return null;
  const out = [];
  const leaf = (head, x) => {
    if (Array.isArray(x)) {
      for (const y of x) leaf(head + "[]", y);
    } else if (x && typeof x === "object") {
      for (const k of Object.keys(x)) leaf(head + "." + k, x[k]);
    } else out.push(head + "=" + JSON.stringify(x) + "]");
  };
  leaf("a:" + tag + "[" + name + "$", j);
  return out;
}

function canonNode(n, raw) {
  if (n.nodeType === 3)
    return raw ? n.nodeValue : n.nodeValue.replace(/\s+/g, " ").trim();
  if (n.nodeType === 8) return "<!--" + n.nodeValue + "-->";
  if (n.nodeType !== 1) return "";
  const attrs = [...n.attributes]
    .filter((a) => a.name !== "sid")
    .map((a) =>
      a.name === "class"
        ? 'class="' +
          a.value.split(/\s+/).filter(Boolean).sort().join(" ") +
          '"'
        : a.name + '="' + attrValue(a) + '"',
    )
    .sort()
    .join(" ");
  const kids =
    n.localName === "template" && n.content
      ? n.content.childNodes
      : n.childNodes;
  const r = raw || RAW.has(n.localName);
  let inner = "";
  let lastText = false;
  for (const k of kids) {
    const s = canonNode(k, r);
    if (!s) continue;
    if (k.nodeType === 3 && lastText && !r) inner += " ";
    inner += s;
    lastText = k.nodeType === 3;
  }
  return (
    "<" +
    n.localName +
    (attrs ? " " + attrs : "") +
    ">" +
    inner +
    "</" +
    n.localName +
    ">"
  );
}
const canonDoc = (d) => canonNode(d.body || d.documentElement, false);
const canonHtml = (html) => canonDoc(parse(whole(html)));

const stripSids = (html) => html.replace(/\ssid=("[^"]*"|'[^']*')/g, "");
const kidsOf = (el) => {
  const out = [];
  const parent = el.localName === "template" && el.content ? el.content : el;
  for (let k = parent.firstElementChild; k; k = k.nextElementSibling)
    out.push(k);
  return out;
};
/** Map elements of tree a to tree b when their element skeletons are the same; null otherwise. */
function elementLockstep(a, b) {
  const m = new Map();
  const go = (x, y) => {
    if (x.localName !== y.localName) return false;
    m.set(x, y);
    const kx = kidsOf(x),
      ky = kidsOf(y);
    if (kx.length !== ky.length) return false;
    return kx.every((k, i) => go(k, ky[i]));
  };
  return go(a, b) ? m : null;
}
/** sid -> element of targetRoot, read from the sid-bearing source of the same tree. */
function sidMap(sidHtml, targetRoot) {
  const d = parse(whole(sidHtml));
  const m = elementLockstep(d.documentElement, targetRoot);
  const out = new Map();
  if (!m) return out;
  for (const el of d.querySelectorAll("[sid]")) {
    const t = m.get(el);
    if (t) out.set(el.getAttribute("sid"), t);
  }
  return out;
}
const tagCounts = (els) => {
  const m = new Map();
  for (const el of els) m.set(el.localName, (m.get(el.localName) || 0) + 1);
  return m;
};

function identityCheck(obs, beforeSid, afterSid) {
  const p = obs.raw.p;
  const out = p.live;
  const rToOut = elementLockstep(p.remote.documentElement, out.documentElement);
  // churn: elements created beyond what the tag counts require
  const pre = [...p.preMerge.keys()];
  const preSet = new Set(pre);
  const now = [...out.querySelectorAll("*")];
  const created = now.filter((el) => !preSet.has(el)).length;
  const need = tagCounts(p.remote.querySelectorAll("*"));
  const had = tagCounts(pre);
  let minCreated = 0;
  for (const [tag, n] of need)
    minCreated += Math.max(0, n - (had.get(tag) || 0));
  const res = { created, minCreated };
  if (!rToOut) return res;
  const capBySid = sidMap(beforeSid, p.cap.documentElement);
  const remoteBySid = sidMap(afterSid, p.remote.documentElement);
  const outToSid = new Map();
  for (const [id, rEl] of remoteBySid) {
    const o = rToOut.get(rEl);
    if (o) outToSid.set(o, id);
  }
  res.tracked = 0;
  res.kept = 0;
  res.lost = [];
  res.swapped = [];
  for (const [id, rEl] of remoteBySid) {
    const capEl = capBySid.get(id);
    const liveEl = capEl && p.capToLive.get(capEl);
    if (!liveEl || liveEl.localName !== rEl.localName) continue;
    res.tracked++;
    const outEl = rToOut.get(rEl);
    if (outEl === liveEl) res.kept++;
    else if (out.contains(liveEl))
      res.swapped.push(id + "=>" + (outToSid.get(liveEl) || "?"));
    else res.lost.push(id);
  }
  return res;
}

/** Under clay identity a sid is the element's synthetic id. An element whose tag changed is a new element in a real page, so it gets a new id. */
function retagSids(base, html) {
  if (!base.sidTags) {
    base.sidTags = new Map();
    for (const el of parse(whole(base.before.html)).querySelectorAll("[sid]"))
      base.sidTags.set(el.getAttribute("sid"), el.localName);
  }
  let out = html;
  for (const el of parse(whole(html)).querySelectorAll("[sid]")) {
    const id = el.getAttribute("sid");
    if (base.sidTags.has(id) && base.sidTags.get(id) !== el.localName)
      out = out.replace(
        'sid="' + id + '"',
        'sid="' + id + "~" + el.localName + '"',
      );
  }
  return out;
}

/** Whole-document multisets: words, elements by tag, attribute facts. Immune to reorders and moves. */
function bag(d) {
  const m = new Map();
  const inc = (k) => m.set(k, (m.get(k) || 0) + 1);
  const walk = (n) => {
    if (n.nodeType === 3) {
      for (const w of n.nodeValue.match(
        /[\p{L}\p{N}]+(?:[.,:'’\/-][\p{L}\p{N}]+)*/gu,
      ) || [])
        inc("w:" + w);
      return;
    }
    if (n.nodeType !== 1) return;
    inc("e:" + n.localName);
    for (const a of n.attributes) {
      if (a.name === "sid") continue;
      if (a.name === "class") {
        for (const t of a.value.split(/\s+/))
          if (t) inc("a:" + n.localName + "." + t);
      } else if (a.name === "style") {
        for (const s of a.value.split(";")) {
          const v = s.replace(/\s+/g, "");
          if (v) inc("a:" + n.localName + "{" + v + "}");
        }
      } else {
        const ks = attrKeys(n.localName, a.name, a.value);
        if (ks) for (const k of ks) inc(k);
        else inc("a:" + n.localName + "[" + a.name + "=" + attrValue(a) + "]");
      }
    }
    const kids =
      n.localName === "template" && n.content
        ? n.content.childNodes
        : n.childNodes;
    for (const k of kids) walk(k);
  };
  walk(d.documentElement);
  return m;
}
/** Three-way count arithmetic per key. Exact when at most one side changed the count; a range when both did. */
function conservation(B, L, R, O, same, excused) {
  const keys = new Set([...B.keys(), ...L.keys(), ...R.keys(), ...O.keys()]);
  const out = { lost: [], extra: [], soft: [], policy: [] };
  for (const k of keys) {
    const b = B.get(k) || 0,
      l = L.get(k) || 0,
      r = R.get(k) || 0,
      o = O.get(k) || 0;
    if (l === b || r === b || same) {
      const e = l === b ? r : l;
      if (o === e) continue;
      if (excused.has(k)) out.policy.push(k);
      else if (o < e) out.lost.push(k + " " + o + "<" + e);
      else out.extra.push(k + " " + o + ">" + e);
    } else {
      const c = [l, r, l + r - b];
      if (o < Math.min(...c) || o > Math.max(...c))
        out.soft.push(
          k + " " + o + " not in " + Math.min(...c) + ".." + Math.max(...c),
        );
    }
  }
  return out;
}

const brief = (v) => {
  const s = JSON.stringify(v, (k, x) => (x && x.nodeType ? "[node]" : x));
  return s && s.length > 400 ? s.slice(0, 400) + "…" : s;
};

const KEEP_WS = new Set(["pre", "textarea", "script", "style"]);
/** Remove indentation: whitespace-only text nodes that hold a line break, outside pre, textarea, script and style. */
function tighten(html) {
  const isWhole = /^\s*<(!doctype|html)/i.test(html);
  const d = parse(whole(html));
  const drop = [];
  const walk = (n) => {
    const kids =
      n.localName === "template" && n.content
        ? n.content.childNodes
        : n.childNodes;
    for (const k of kids) {
      if (k.nodeType === 3) {
        if (!/\S/.test(k.nodeValue) && k.nodeValue.includes("\n")) drop.push(k);
      } else if (k.nodeType === 1 && !KEEP_WS.has(k.localName)) walk(k);
    }
  };
  walk(d.documentElement);
  for (const k of drop) k.remove();
  return isWhole ? serialize(d) : d.body.innerHTML;
}

async function runOne(base, ctype, identity, a, b, opt = {}) {
  const prep0 =
    identity === "default" ? stripSids : (html) => retagSids(base, html);
  const prep = opt.tight ? (html) => tighten(prep0(html)) : prep0;
  const before = prep(base.before.html);
  const ah = prep(a.html);
  const bh = b ? prep(b.html) : null;
  const c = {
    title:
      base.slug +
      ":" +
      ctype +
      ":" +
      identity +
      ":" +
      a.slug +
      (b ? "+" + b.slug : ""),
    identity,
    base: before,
  };
  if (ctype === "clean") {
    c.shape = "clean";
    c.remote = ah;
  } else if (ctype === "local") {
    c.shape = "dirty";
    c.local = ah;
    c.remote = before;
  } else if (ctype === "echo") {
    c.shape = "dirty";
    c.local = ah;
    c.remote = ah;
  } else {
    c.shape = "dirty";
    c.local = ah;
    c.remote = bh;
  }
  if (opt.conflicts) c.options = { conflicts: opt.conflicts };
  if (CHECK_OFF) c.options = Object.assign({}, c.options, CHECK_OFF_OPTIONS);
  const rec = {
    seat: base.seat,
    base: base.slug,
    ctype,
    identity,
    a: a.slug,
    b: b ? b.slug : null,
    kindsA: a.kinds,
    kindsB: b ? b.kinds : null,
    actorA: a.meta.actor,
    actorB: b ? b.meta.actor : null,
    tags: base.tags,
    props: [],
    flags: [],
  };
  let why = null;
  try {
    why = invalid(normalize(c));
  } catch (e) {
    why = "inputs do not parse: " + String(e.message).slice(0, 120);
  }
  if (why) {
    rec.status = "invalid";
    rec.reason = why;
    return { rec, c };
  }
  const t = performance.now();
  let j;
  try {
    j = await judge(E, c, {
      parity: ctype === "clean" && identity === "default",
    });
  } catch (e) {
    rec.status = "harness-error";
    rec.flags.push("crash");
    rec.reason = String((e && e.stack) || e)
      .split("\n")
      .slice(0, 2)
      .join(" | ");
    return { rec, c };
  }
  rec.ms = +(performance.now() - t).toFixed(1);
  rec.props = [...new Set(j.violations.map((v) => v.prop))].sort();
  rec.ambiguous = (j.ambiguous || []).length;
  if (j.violations.length) rec.violations = j.violations.slice(0, 3).map(brief);
  const obs = j.obs;
  if (!obs || rec.props.includes("crash")) rec.flags.push("crash");
  if (rec.props.includes("fast-full")) rec.flags.push("fast-full");
  if (obs) {
    const p = obs.raw.p;
    rec.conflicts = (obs.raw.report.conflicts || []).length;
    rec.conflictKinds = [
      ...new Set(
        (obs.raw.report.conflicts || []).map(
          (k) => k.kind + (k.detail ? ":" + k.detail : ""),
        ),
      ),
    ];
    rec.replaced = (obs.replaced || []).length;
    rec.diverged = !!obs.raw.report.localDiverged;
    const picks = silentPicks(obs.raw.report);
    if (picks.length) rec.picks = picks.length;
    recordCheck(rec, obs.raw.report);
    rec.canon = canonDoc(p.live);
    const excused = new Set();
    // A silent pick (a decision with a detail, such as one value kept over
    // another) gave up one side's words on purpose, like a conflict does.
    const silent = (obs.raw.report.decisions || []).filter((d) => d.detail);
    rec.silent = silent.length;
    for (const k of [...(obs.raw.report.conflicts || []), ...silent]) {
      if (k.kind === "structure") continue;
      for (const side of [k.base, k.local, k.remote, k.resolved])
        if (typeof side === "string")
          for (const w of side
            .replace(/<[^>]*>/g, " ")
            .match(/[\p{L}\p{N}]+(?:[.,:'’\/-][\p{L}\p{N}]+)*/gu) || [])
            excused.add("w:" + w);
      if (k.kind !== "text" && k.el && k.el.localName) {
        const nm = k.name || k.attr || k.detail || "";
        for (const side of [k.base, k.local, k.remote, k.resolved])
          if (typeof side === "string") {
            excused.add("a:" + k.el.localName + "[" + nm + "=" + side + "]");
            for (const x of attrKeys(k.el.localName, nm, side) || [])
              excused.add(x);
            for (const t of side.split(/\s+/))
              if (t) excused.add("a:" + k.el.localName + "." + t);
            for (const t of side.split(";")) {
              const v = t.replace(/\s+/g, "");
              if (v) excused.add("a:" + k.el.localName + "{" + v + "}");
            }
          }
      }
    }
    const cons = conservation(
      bag(p.base),
      bag(p.cap),
      bag(p.remote),
      bag(p.live),
      ctype === "echo",
      excused,
    );
    for (const k of ["lost", "extra", "soft"])
      if (cons[k].length) {
        rec["n" + k] = cons[k].length;
        rec[k] = cons[k].slice(0, 5);
        rec.flags.push("cons-" + k);
      }
    if (cons.policy.length) rec.contested = cons.policy.length;
    const kinds = new Set(rec.conflictKinds.map((x) => x.split(":").pop()));
    rec.policy = [
      "edit-beats-delete",
      "move-beats-delete",
      "both-moved",
      "both-reordered",
    ].filter((x) => kinds.has(x));
    if (ctype === "clean") {
      const id = identityCheck(obs, base.before.html, a.html);
      rec.created = id.created;
      rec.minCreated = id.minCreated;
      if (id.created > id.minCreated) rec.flags.push("churn");
      if (id.tracked != null) {
        rec.idTracked = id.tracked;
        rec.idKept = id.kept;
        if (id.lost.length) {
          rec.idLost = id.lost;
          rec.flags.push("identity-recreated");
        }
        if (id.swapped.length) {
          rec.idSwapped = id.swapped;
          rec.flags.push("identity-swapped");
        }
      } else rec.flags.push("clean-structure-differs");
      if (obs.html !== serialize(p.remote))
        rec.flags.push(
          rec.canon === canonDoc(p.remote)
            ? "clean-whitespace-differs"
            : "clean-content-differs",
        );
      if (rec.diverged) rec.flags.push("clean-diverged");
    }
    if (ctype === "local" && obs.html !== p.liveBefore)
      rec.flags.push(
        rec.canon === canonDoc(p.cap)
          ? "local-whitespace-changed"
          : "local-content-changed",
      );
    if (ctype === "echo") {
      if (obs.html !== serialize(p.remote))
        rec.flags.push(
          canonDoc(p.live) === canonDoc(p.remote)
            ? "echo-whitespace-differs"
            : "echo-not-identical",
        );
      if (rec.conflicts) rec.flags.push("echo-conflict");
    }
    if (ctype === "pair" || ctype === "pairtight" || ctype === "pairmirror") {
      const both = base.both.find(
        (x) =>
          (x.a === a.slug && x.b === b.slug) ||
          (x.a === b.slug && x.b === a.slug),
      );
      if (both) {
        rec.hasExpect = true;
        if (canonHtml(both.html) !== rec.canon)
          rec.flags.push("expect-mismatch");
      }
    }
    const fired = rec.flags.includes("check-fired");
    if (
      fired &&
      ((rec.hasExpect && !rec.flags.includes("expect-mismatch")) ||
        ((ctype === "clean" || ctype === "local" || ctype === "echo") &&
          !rec.flags.some((f) => DIFFERS.has(f))))
    )
      rec.flags.push("check-false-alarm");
    if (
      rec.check &&
      !fired &&
      !rec.conflicts &&
      !rec.picks &&
      (rec.flags.includes("cons-lost") || rec.flags.includes("cons-extra"))
    )
      rec.flags.push("check-missed");
    if (rec.ms > 150) rec.flags.push("slow");
  }
  rec.status = rec.flags.length ? "flagged" : "pass";
  return { rec, c, j };
}

/** Second hop. Tab 1 (local a, got b) saved M1. Tab 2 (local b, got a) holds M2 and now receives M1 with the frame a as its base. */
async function runRound2(base, a, b, r1, r2) {
  const rec = {
    seat: base.seat,
    base: base.slug,
    ctype: "round2",
    identity: "default",
    a: a.slug,
    b: b.slug,
    kindsA: a.kinds,
    kindsB: b.kinds,
    tags: base.tags,
    props: [],
    flags: [],
  };
  if (!r1.j || !r1.j.obs || !r2.j || !r2.j.obs) {
    rec.status = "invalid";
    return { rec };
  }
  const p1 = r1.j.obs.raw.p;
  const m1 = serialize(p1.live),
    m2 = serialize(r2.j.obs.raw.p.live);
  const c = {
    title: base.slug + ":round2:" + a.slug + "+" + b.slug,
    identity: "default",
    shape: "dirty",
    base: whole(stripSids(a.html)),
    local: m2,
    remote: m1,
  };
  if (CHECK_OFF) c.options = CHECK_OFF_OPTIONS;
  let j;
  try {
    j = await judge(E, c, { parity: false });
  } catch (e) {
    rec.status = "harness-error";
    rec.flags.push("crash");
    rec.reason = String(e && e.message).slice(0, 200);
    return { rec };
  }
  const obs = j.obs;
  if (!obs) {
    rec.status = "flagged";
    rec.flags.push("crash");
    return { rec };
  }
  const p = obs.raw.p;
  rec.conflicts = (obs.raw.report.conflicts || []).length;
  rec.conflictKinds = [
    ...new Set(
      (obs.raw.report.conflicts || []).map(
        (k) => k.kind + (k.detail ? ":" + k.detail : ""),
      ),
    ),
  ];
  rec.diverged = !!obs.raw.report.localDiverged;
  const picks = silentPicks(obs.raw.report);
  if (picks.length) rec.picks = picks.length;
  recordCheck(rec, obs.raw.report);
  const cons = conservation(
    bag(p1.base),
    bag(p1.cap),
    bag(p1.remote),
    bag(p.live),
    false,
    new Set(),
  );
  const first = r1.rec;
  for (const k of ["lost", "extra"])
    if (cons[k].length > (first["n" + k] || 0) + (first.contested || 0)) {
      rec["n" + k] = cons[k].length;
      rec[k] = cons[k].slice(0, 5);
      rec.flags.push("round2-" + k);
    }
  if (canonDoc(p.live) !== canonDoc(p1.live))
    rec.flags.push("round2-not-converged");
  if (rec.conflicts) rec.flags.push("round2-conflict");
  rec.status = rec.flags.length ? "flagged" : "pass";
  return { rec };
}

/** A clean tab whose result differed from the frame saves it. Does the sender then settle on that save, or drift again? */
async function runPing(base, a, r) {
  const rec = {
    seat: base.seat,
    base: base.slug,
    ctype: "ping",
    identity: "default",
    a: a.slug,
    b: null,
    kindsA: a.kinds,
    tags: base.tags,
    props: [],
    flags: [],
  };
  let prev = whole(stripSids(a.html));
  let cur = serialize(r.j.obs.raw.p.live);
  rec.hops = 0;
  for (let i = 0; i < 4; i++) {
    let j;
    try {
      j = await judge(
        E,
        {
          title: "ping",
          identity: "default",
          shape: "clean",
          base: prev,
          remote: cur,
          ...(CHECK_OFF ? { options: CHECK_OFF_OPTIONS } : {}),
        },
        { parity: false },
      );
    } catch (e) {
      rec.status = "harness-error";
      rec.flags.push("crash");
      return { rec };
    }
    if (!j.obs) {
      rec.status = "flagged";
      rec.flags.push("crash");
      return { rec };
    }
    rec.hops++;
    const out = serialize(j.obs.raw.p.live);
    if (out === cur) {
      rec.status = "pass";
      return { rec };
    }
    prev = cur;
    cur = out;
  }
  rec.flags.push("ping-not-settled");
  rec.status = "flagged";
  return { rec };
}

const bases = loadBases().filter((_, k) => k % shardCount === shardIndex - 1);

if (show) {
  const [slug, ctype, identity, ea, eb] = show;
  const base = bases.find((b) => b.slug === slug);
  if (!base) {
    console.log("no base " + slug);
    process.exit(1);
  }
  const a = base.edits.find((e) => e.slug === ea);
  const b = eb ? base.edits.find((e) => e.slug === eb) : null;
  const { rec, c, j } = await runOne(base, ctype, identity, a, b, {
    tight: ctype === "pairtight",
  });
  const { canon, ...rest } = rec;
  console.log("== context: " + base.meta.context);
  console.log("== A: " + a.meta.note + (b ? "\n== B: " + b.meta.note : ""));
  console.log("== BASE\n" + c.base);
  if (c.local) console.log("== LOCAL (" + a.slug + ")\n" + c.local);
  console.log(
    "== REMOTE (" +
      (ctype === "pair"
        ? b.slug
        : ctype === "clean" || ctype === "echo"
          ? a.slug
          : "base") +
      ")\n" +
      (c.remote === c.base ? "(same as base)" : c.remote),
  );
  if (j && j.obs)
    console.log("== OUTPUT BODY\n" + j.obs.raw.p.live.body.innerHTML);
  const both =
    b &&
    base.both.find(
      (x) =>
        (x.a === a.slug && x.b === b.slug) ||
        (x.a === b.slug && x.b === a.slug),
    );
  if (both) console.log("== EXPECTED (author)\n" + both.html);
  console.log("== RECORD\n" + JSON.stringify(rest, null, 1));
  if (j && j.obs)
    console.log(
      "== CONFLICTS\n" +
        (j.obs.raw.report.conflicts || []).slice(0, 6).map(brief).join("\n"),
    );
  process.exit(0);
}

const t0 = performance.now();
const lines = [];
let n = 0;
for (const base of limit ? bases.slice(0, limit) : bases) {
  const E6 = base.edits;
  const pairDefault = new Map();
  const pairClay = new Map();
  const push = (r) => {
    const { canon, ...rest } = r.rec;
    lines.push(JSON.stringify(rest));
    n++;
    return r.rec;
  };
  for (const a of E6) {
    if (MODES.has("clean")) {
      const r = await runOne(base, "clean", "default", a);
      push(r);
      if (r.rec.flags.includes("clean-diverged") && r.j && r.j.obs)
        push(await runPing(base, a, r));
    }
    if (MODES.has("cleanclay")) push(await runOne(base, "clean", "clay", a));
    if (MODES.has("local")) push(await runOne(base, "local", "default", a));
    if (MODES.has("echo")) push(await runOne(base, "echo", "default", a));
  }
  for (const a of E6)
    for (const b of E6) {
      if (a === b) continue;
      const key = a.slug + "|" + b.slug;
      if (MODES.has("pair"))
        pairDefault.set(key, await runOne(base, "pair", "default", a, b));
      if (MODES.has("pairclay"))
        pairClay.set(key, await runOne(base, "pair", "clay", a, b));
    }
  for (const [key, r] of pairDefault) {
    const [sa, sb] = key.split("|");
    const rev = pairDefault.get(sb + "|" + sa);
    if (rev && r.rec.canon && rev.rec.canon && r.rec.canon !== rev.rec.canon)
      r.rec.flags.push(
        r.rec.conflicts || rev.rec.conflicts || r.rec.silent || rev.rec.silent
          ? "asymmetric-with-conflict"
          : "asymmetric-silent",
      );
    const clay = pairClay.get(key);
    if (clay && r.rec.canon && clay.rec.canon && r.rec.canon !== clay.rec.canon)
      r.rec.flags.push("differs-from-id-aware");
    if (r.rec.flags.length) r.rec.status = "flagged";
    push(r);
  }
  for (const [, r] of pairClay) push(r);
  if (MODES.has("round2"))
    for (let x = 0; x < E6.length; x++)
      for (let y = x + 1; y < E6.length; y++) {
        const r1 = pairDefault.get(E6[x].slug + "|" + E6[y].slug),
          r2 = pairDefault.get(E6[y].slug + "|" + E6[x].slug);
        if (r1 && r2) push(await runRound2(base, E6[x], E6[y], r1, r2));
      }
  if (MODES.has("pairmirror"))
    for (const a of E6)
      for (const b of E6) {
        if (a === b) continue;
        // Same winner on both tabs: here local (a) wins, and in the default run of (b, a) remote (a) wins.
        const r = await runOne(base, "pairmirror", "default", a, b, {
          conflicts: "local",
        });
        const other = pairDefault.get(b.slug + "|" + a.slug);
        if (
          other &&
          r.rec.canon &&
          other.rec.canon &&
          r.rec.canon !== other.rec.canon
        )
          r.rec.flags.push(
            r.rec.conflicts || other.rec.conflicts
              ? "mirror-differs-with-conflict"
              : "mirror-differs-silent",
          );
        r.rec.status = r.rec.flags.length ? "flagged" : "pass";
        push(r);
      }
  if (MODES.has("pairtight"))
    for (const a of E6)
      for (const b of E6)
        if (a !== b)
          push(
            await runOne(base, "pairtight", "default", a, b, { tight: true }),
          );
  if (!quiet && bases.indexOf(base) % 25 === 24)
    console.error(
      "… " +
        (bases.indexOf(base) + 1) +
        " bases, " +
        n +
        " cases, " +
        Math.round((performance.now() - t0) / 1000) +
        "s",
    );
}
if (outPath) writeFileSync(outPath, lines.join("\n") + "\n");
console.log(
  JSON.stringify({
    bases: limit ? Math.min(limit, bases.length) : bases.length,
    cases: n,
    seconds: +((performance.now() - t0) / 1000).toFixed(1),
  }),
);
