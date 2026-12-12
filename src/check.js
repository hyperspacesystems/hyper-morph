/**
 * check.js: the result check. After a merge, count what the three inputs and
 * the merged result hold (words, elements, attribute values, ids, chosen
 * options) and report where the result has fewer or more than any correct
 * merge could. It knows nothing about how the merge works and never changes
 * a document. Failures carry counts only, never page content.
 */

import { attrMode } from "./attr-mode.js";

const MARKS = new Set(
  "a abbr b bdi bdo cite code data del dfn em font i ins kbd mark q s samp small span strike strong sub sup time tt u var br wbr".split(
    " ",
  ),
);
const BOOLEAN = new Set(
  "allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert ismap itemscope loop multiple muted nomodule novalidate open playsinline readonly required reversed selected".split(
    " ",
  ),
);
const WORDY = /[\p{L}\p{N}]/u;
// Words are counted whole, as the corpus runner counts them: a number, date
// or time keeps its inner punctuation ("171.50", "9:30", "2026-12-11"), so a
// number neither side wrote shows up. Scripts written without spaces count
// one grapheme at a time. A conflict excuses every word that shares a piece
// (a run of letters or digits) with it, since the merge may split a number.
const TOKEN =
  /[\p{L}\p{M}\p{N}_'\u2019]+(?:[.,:'\u2019/-][\p{L}\p{M}\p{N}]+)*/gu;
const PIECE = /[\p{L}\p{M}\p{N}_'\u2019]+/gu;
const NO_SPACE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const GRAPHEME = /\P{M}\p{M}*/gu;
const WHAT = {
  w: "word",
  e: "element",
  a: "attribute",
  "#": "id",
  c: "choice",
};
// Conflicts about order or placement only: a count cannot change through
// them, so they excuse nothing.
const ORDER_ONLY = new Set(["both-reordered", "both-moved"]);

/** Test only: how many bags were built, so a test can prove a clean tab walks no tree. */
export const counters = { bags: 0 };

const inc = (bag, k, n = 1) => bag.set(k, (bag.get(k) || 0) + n);

function addText(bag, s, prefix = "w:", suffix = "") {
  if (!WORDY.test(s)) return;
  for (const t of s.match(TOKEN) || []) {
    if (!WORDY.test(t)) continue;
    if (NO_SPACE.test(t)) {
      for (const g of t.match(GRAPHEME))
        if (WORDY.test(g)) inc(bag, prefix + g + suffix);
    } else inc(bag, prefix + t + suffix);
  }
}

// One key per leaf of a JSON value; array items share their array's path,
// so an item added at the front shifts nothing. An empty object or array
// holds nothing.
function addJson(bag, head, x) {
  if (Array.isArray(x)) {
    for (const v of x) addJson(bag, head + "[]", v);
  } else if (x && typeof x === "object") {
    const keys = Object.keys(x);
    for (const k of keys) addJson(bag, head + "." + k, x[k]);
  } else inc(bag, head + "=" + JSON.stringify(x) + "]");
}

/** mode: how the attribute merges (attrMode): "tokens" splits it like class, "words" into words, "json" into leaves. */
function addAttr(bag, tag, name, value, mode) {
  if (mode === "words")
    addText(bag, value, "a:" + tag + "[" + name + "~w:", "]");
  else if (mode === "json")
    addJson(bag, "a:" + tag + "[" + name + "$", JSON.parse(value));
  else if (name === "class" || mode === "tokens") {
    for (const t of new Set(value.split(/\s+/)))
      if (t)
        inc(
          bag,
          name === "class"
            ? "a:" + tag + "." + t
            : "a:" + tag + "[" + name + "~" + t + "]",
        );
  } else if (name === "style") {
    const decls = new Map();
    for (const s of value.split(";")) {
      const v = s.replace(/\s+/g, "");
      if (!v) continue;
      const colon = s.indexOf(":");
      decls.set(colon < 0 ? v : s.slice(0, colon).trim().toLowerCase(), v);
    }
    for (const v of decls.values()) inc(bag, "a:" + tag + "{" + v + "}");
  } else if (BOOLEAN.has(name)) inc(bag, "a:" + tag + "[" + name + "]");
  else inc(bag, "a:" + tag + "[" + name + "=" + value + "]");
}

/**
 * Count one tree into a bag: Map from key to count.
 *   w:<word>  e:<tag>  a:<tag>.<class>  a:<tag>{<style>}  a:<tag>[<name>]  a:<tag>[<name>=<value>]  a:<tag>[<name>~<token>]
 *   #:<id|data-id>=<value>  c:r|<form>|<name> (checked radios)  c:s|<select> (selected options)
 * rules: { ignored(el), remoteWins(el), opaque(el), ignoreAttribute(el, name), attributeMerge(el, name), expand(el) }
 * expand(el) returns the element to count in place of el (the remote twin of
 * an unchanged merged element), or null. Adjacent text nodes are read as one
 * text, as the merge reads them. A formatting mark is neither an element nor
 * a set of attributes here, since a text merge may split or join it; only its
 * ids count. Radios and options inside a template are not chosen.
 */
export function bagOf(
  root,
  rules = {},
  into = new Map(),
  childrenOnly = false,
) {
  counters.bags++;
  let forms = 0,
    selects = 0;
  const kidsOf = (el) =>
    el.localName === "template" && el.content
      ? el.content.childNodes
      : el.childNodes;
  const walkKids = (el, form, select, inert) => {
    let text = "";
    for (const k of kidsOf(el)) {
      if (k.nodeType === 3) {
        text += k.nodeValue;
        continue;
      }
      if (text) addText(into, text);
      text = "";
      walk(k, form, select, inert);
    }
    if (text) addText(into, text);
  };
  const walk = (n, form, select, inert) => {
    if (n.nodeType === 3) {
      addText(into, n.nodeValue);
      return;
    }
    if (n.nodeType !== 1) return;
    if (rules.ignored?.(n) || rules.remoteWins?.(n)) return;
    const el = rules.expand?.(n) || n;
    const tag = el.localName;
    const mark = MARKS.has(tag);
    if (!mark) inc(into, "e:" + tag);
    for (const a of el.attributes) {
      if (rules.ignoreAttribute?.(el, a.name)) continue;
      if ((a.name === "id" || a.name === "data-id") && a.value)
        inc(into, "#:" + a.name + "=" + a.value);
      if (mark) continue;
      const mode = attrMode([el], a.name, [a.value], rules);
      if (mode === "max") continue;
      addAttr(into, tag, a.name, a.value, mode);
    }
    if (tag === "template") inert = true;
    else if (tag === "form") form = el.id ? "#" + el.id : ++forms;
    else if (tag === "select")
      select = el.hasAttribute("multiple") ? 0 : ++selects;
    else if (
      !inert &&
      tag === "input" &&
      (el.getAttribute("type") || "").toLowerCase() === "radio" &&
      el.getAttribute("name") &&
      el.hasAttribute("checked") &&
      !rules.ignoreAttribute?.(el, "checked")
    )
      inc(
        into,
        "c:r|" +
          (el.getAttribute("form") ? "#" + el.getAttribute("form") : form) +
          "|" +
          el.getAttribute("name"),
      );
    else if (
      !inert &&
      tag === "option" &&
      select &&
      el.hasAttribute("selected") &&
      !rules.ignoreAttribute?.(el, "selected")
    )
      inc(into, "c:s|" + select);
    if (rules.opaque?.(el)) return;
    if (tag === "script" || tag === "style") return;
    walkKids(el, form, select, inert);
  };
  if (childrenOnly && root.nodeType === 1) walkKids(root, 0, 0, false);
  else walk(root, 0, 0, false);
  return into;
}

/** The node a recovery path names under root: integers index childNodes, "content" enters a template. */
function at(root, path) {
  let n = root;
  for (const step of path) {
    if (!n) return null;
    n = step === "content" ? n.content : n.childNodes[step];
  }
  return n || null;
}

const SIDES = ["base", "local", "remote", "merged"];

/**
 * What the conflicts excuse: per key, how far the result may stray from the
 * allowed range. Each conflict excuses only what it names: a text conflict
 * its own words (and, for inline content, the markup in its fragments), an
 * attribute conflict that attribute on that tag, a structure conflict the
 * contents of its own subject, found through the recovery paths on every
 * side. Conflicts about order only, and text conflicts in comments, scripts
 * and styles (which are not counted), excuse nothing.
 */
function excusesOf(conflicts, roots, rules, sideRules, decisions) {
  const excused = new Map();
  // A silent pick (a decision with a detail) gave up the other side's value
  // on purpose: its values are excused like a plain text conflict's.
  // An element kept beside a rebuild holds again what the rebuild holds in
  // its new form, and the rebuild keeps the words the edit replaced: both
  // may only add to the page, never take from it. A row deleted against a
  // change made to every row drops what that change added to it.
  const extraOk = new Map();
  for (const d of decisions || []) {
    if (!d.detail) continue;
    // A value picked inside an attribute merged by words.
    const attrWords =
      d.kind === "attr" && d.el?.nodeType === 1
        ? ["a:" + d.el.localName + "[" + d.name + "~w:", "]"]
        : [];
    for (const s of [d.base, d.local, d.remote, d.resolved])
      if (typeof s === "string") addText(excused, s, ...attrWords);
    if (d.detail === "kept-beside-rebuild") {
      if (d.el && d.el.nodeType === 1) bagOf(d.el, rules, extraOk);
      if (d.base && d.base.nodeType === 1) bagOf(d.base, sideRules, extraOk);
    } else if (
      d.detail === "delete-beats-bulk-change" &&
      d.base?.nodeType === 1 &&
      d.edited?.nodeType === 1
    ) {
      const was = bagOf(d.base, sideRules, new Map());
      for (const [k, n] of bagOf(d.edited, sideRules, new Map())) {
        const more = n - (was.get(k) || 0);
        if (more > 0) excused.set(k, (excused.get(k) || 0) + more);
      }
    }
  }
  const subjectNodes = (c) => {
    const s = c.recovery && c.recovery.subject;
    if (!s) return [];
    const out = [];
    for (const side of SIDES)
      for (const p of s[side] || []) {
        const n = at(roots[side], p);
        if (n) out.push({ n, side });
      }
    return out;
  };
  for (const c of conflicts || []) {
    if (c.kind === "text") {
      if (c.recovery?.subject?.nodeType === 8) continue;
      const first = subjectNodes(c)[0];
      const host =
        first && (first.n.nodeType === 1 ? first.n : first.n.parentNode);
      if (host && (host.localName === "script" || host.localName === "style"))
        continue;
      const html =
        c.recovery?.text?.encoding === "html" || c.range !== undefined;
      for (const s of [c.base, c.local, c.remote, c.resolved]) {
        if (typeof s !== "string") continue;
        if (!html) {
          addText(excused, s);
          continue;
        }
        const t = roots.base.ownerDocument.createElement("template");
        t.innerHTML = s;
        bagOf(t, sideRules, excused, true);
      }
    } else if (c.kind === "attr") {
      const el = subjectNodes(c).find((x) => x.n.nodeType === 1);
      if (!el) continue;
      for (const v of [c.base, c.local, c.remote, c.resolved])
        if (typeof v === "string")
          addAttr(
            excused,
            el.n.localName,
            c.name,
            v,
            attrMode([el.n], c.name, [v], rules),
          );
    } else if (c.kind === "structure" && !ORDER_ONLY.has(c.detail)) {
      for (const { n, side } of subjectNodes(c)) {
        if (n.nodeType === 1)
          bagOf(n, side === "merged" ? rules : sideRules, excused);
        else if (n.nodeType === 3) addText(excused, n.nodeValue);
      }
    }
  }
  return { excused, extraOk };
}

function evaluate({
  base,
  local,
  remote,
  merged,
  conflicts,
  decisions,
  clean,
  localDiverged,
  childrenOnly = false,
  rules = {},
}) {
  if (clean)
    return localDiverged
      ? [
          {
            kind: "clean-differs",
            what: "page",
            key: "",
            expected: 0,
            actual: 1,
          },
        ]
      : [];
  const sideRules = Object.assign({}, rules, { expand: null });
  const B = bagOf(base, sideRules, new Map(), childrenOnly),
    L = bagOf(local, sideRules, new Map(), childrenOnly),
    R = bagOf(remote, sideRules, new Map(), childrenOnly),
    O = bagOf(merged, rules, new Map(), childrenOnly);
  const { excused, extraOk } = excusesOf(
    conflicts,
    { base, local, remote, merged },
    rules,
    sideRules,
    decisions,
  );
  const excusedPieces = new Set();
  for (const k of excused.keys())
    if (k.startsWith("w:"))
      for (const p of k.slice(2).match(PIECE) || []) excusedPieces.add(p);
  const out = [];
  for (const k of new Set([
    ...B.keys(),
    ...L.keys(),
    ...R.keys(),
    ...O.keys(),
  ])) {
    const b = B.get(k) || 0,
      l = L.get(k) || 0,
      r = R.get(k) || 0,
      o = O.get(k) || 0;
    const what = WHAT[k[0]];
    if (k[0] === "#" || k[0] === "c") {
      const most = Math.max(1, b, l, r);
      if (o > most)
        out.push({
          kind: k[0] === "#" ? "duplicate-id" : "several-chosen",
          what,
          key: k,
          expected: most,
          actual: o,
        });
      continue;
    }
    const options = l === b ? [r] : r === b ? [l] : [l, r, l + r - b];
    let slack = excused.get(k) || 0;
    if (
      !slack &&
      k.startsWith("w:") &&
      (k.slice(2).match(PIECE) || []).some((p) => excusedPieces.has(p))
    )
      slack = b + l + r;
    const lo = Math.min(...options),
      hi = Math.max(...options);
    if (o < lo - slack)
      out.push({ kind: "lost", what, key: k, expected: lo, actual: o });
    else if (o > hi + slack + (extraOk.get(k) || 0))
      out.push({ kind: "extra", what, key: k, expected: hi, actual: o });
  }
  return out;
}

/**
 * Judge one merge. clean: the tab had no edits of its own (base is local, or
 * identical to it) or the call was two-way; then only localDiverged is read
 * and no tree is walked. decisions: a silent pick (a decision with a detail)
 * excuses its values like a text conflict. Returns { ok, failures } with one failure per kind
 * and what: { kind, what, count }, never a word, tag, id or name.
 */
export function checkMerge(args) {
  const found = evaluate(args);
  const byKind = new Map();
  for (const f of found) {
    const k = f.kind + "|" + f.what;
    const hit = byKind.get(k);
    if (hit) hit.count++;
    else byKind.set(k, { kind: f.kind, what: f.what, count: 1 });
  }
  return { ok: found.length === 0, failures: [...byKind.values()] };
}

/** Test and corpus use only, not exported from index.js: the failing keys. */
export function explainCheck(args) {
  return evaluate(args);
}
