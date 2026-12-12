// The merge laws: properties every three-way merge must keep, checked on the
// structure fuzz generator's documents. Each law returns the list of problems
// for one seed (empty when the law holds).
import { parse, doc } from "./dom.js";
import { generate } from "../../lib/structure-fuzz.js";
import { merge } from "../../corpus/lib/reproduce.mjs";

const BLOCK =
  /^(P|DIV|UL|OL|LI|SECTION|ARTICLE|H[1-6]|BLOCKQUOTE|TABLE|TBODY|TR|TD|MAIN|HEADER|FOOTER|NAV|ASIDE)$/;
const blocky = (kids) =>
  kids.some((k) => k.nodeType === 1 && BLOCK.test(k.tagName)) &&
  !kids.some((k) => k.nodeType === 3 && /\S/.test(k.nodeValue));

// Pretty-print: a newline and two spaces per level before every child of an
// element that holds blocks and no text of its own.
export function indent(html) {
  const d = parse(doc(html, ""));
  const walk = (el, depth) => {
    const kids = [...el.childNodes];
    if (!blocky(kids)) return;
    for (const k of kids) {
      if (k.nodeType === 3) {
        k.remove();
        continue;
      }
      el.insertBefore(d.createTextNode("\n" + "  ".repeat(depth + 1)), k);
      if (k.nodeType === 1) walk(k, depth + 1);
    }
    el.appendChild(d.createTextNode("\n" + "  ".repeat(depth)));
  };
  walk(d.body, 0);
  return d.body.innerHTML;
}

// The reverse: drop the whitespace between the children of such an element,
// and the whitespace left alone in an element that lost its children.
export function flatten(html) {
  const d = parse(doc(html, ""));
  const walk = (el) => {
    const kids = [...el.childNodes];
    const layout =
      blocky(kids) ||
      (kids.length > 0 &&
        kids.every((k) => k.nodeType === 3 && !/\S/.test(k.nodeValue)));
    for (const k of kids) {
      if (k.nodeType === 3 && layout) k.remove();
      else if (k.nodeType === 1) walk(k);
    }
  };
  walk(d.body);
  return d.body.innerHTML;
}

const differs = (label, got, want) =>
  got === want
    ? []
    : [
        label +
          ": got " +
          JSON.stringify(got) +
          ", want " +
          JSON.stringify(want),
      ];
const noConflict = (label, m) =>
  m.conflicts.length ? [label + ": conflicts " + m.conflicts.join(",")] : [];
const twice = (html) => {
  const seen = new Map();
  for (const t of html.match(/\b[wi]\d+\b/g) || [])
    seen.set(t, (seen.get(t) || 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([t]) => t);
};

const same = (x) => x;

// Each law gets the three documents and a view: the page as it is, or (for the
// indented-content runs) the page with its layout whitespace removed, so a
// listed whitespace-only seed still fails if it starts to lose content.
export const laws = {
  // An incoming version equal to the base changes nothing on the page.
  "law-1-remote-equals-base": async ({ b, l, v = same }) => {
    const m = await merge(b, l, b);
    return [...differs("body", v(m.body), v(l)), ...noConflict("report", m)];
  },
  // A page with no edits of its own becomes the incoming version exactly,
  // with the fast path on or off.
  "law-2-local-equals-base": async ({ b, r, v = same }) => {
    const out = [];
    for (const fastPath of [false, true]) {
      const m = await merge(b, b, r, { fastPath });
      const tag = fastPath ? "fast path " : "";
      out.push(
        ...differs(tag + "body", v(m.body), v(r)),
        ...noConflict(tag + "report", m),
      );
      if (v === same && m.diverged) out.push(tag + "diverged is true");
      if (fastPath && m.fastPathAttempted !== 1)
        out.push("fast path not attempted");
    }
    return out;
  },
  // A save that comes back: both sides hold the same edit.
  "law-3-local-equals-remote": async ({ b, l, v = same }) => {
    const m = await merge(b, l, l);
    return [...differs("body", v(m.body), v(l)), ...noConflict("report", m)];
  },
  // Indentation changes nothing but the whitespace itself, page or report.
  "law-4-indentation": async ({ b, l, r }) => {
    const flat = await merge(b, l, r),
      pretty = await merge(indent(b), indent(l), indent(r));
    return [
      ...differs("indented merge", flatten(pretty.body), flatten(flat.body)),
      ...differs(
        "indented conflicts",
        JSON.stringify(pretty.conflicts),
        JSON.stringify(flat.conflicts),
      ),
    ];
  },
  // Swapping the sides and keeping the same winner gives the same page.
  "law-5-mirror": async ({ b, l, r }) => {
    const one = await merge(b, l, r, { conflicts: "remote" }),
      two = await merge(b, r, l, { conflicts: "local" });
    return differs("mirrored merge", two.body, one.body);
  },
  // After two tabs exchange results, nothing is on the page twice.
  "law-6-second-exchange": async ({ b, l, r }) => {
    const m1 = await merge(b, l, r),
      m2 = await merge(b, r, l);
    const first = [...twice(m1.body), ...twice(m2.body)];
    if (first.length)
      return ["twice after the first merge: " + first.join(",")];
    const x2 = await merge(l, m2.body, m1.body),
      x1 = await merge(r, m1.body, m2.body);
    const dup = [...twice(x2.body), ...twice(x1.body)];
    return dup.length
      ? ["twice after the second exchange: " + dup.join(",")]
      : [];
  },
  // A side that only reformatted contributes no content change.
  "law-7-formatting-only": async ({ b, l, r }) => {
    const one = await merge(b, l, indent(b)),
      two = await merge(b, indent(b), r);
    return [
      ...differs("remote only reformatted", flatten(one.body), flatten(l)),
      ...noConflict("remote only reformatted", one),
      ...differs("local only reformatted", flatten(two.body), flatten(r)),
      ...noConflict("local only reformatted", two),
    ];
  },
};

// Laws 1, 2, 3, 5 and 6 run twice: on the generator's documents as they are
// (no whitespace between tags) and on the same documents pretty-printed.
// Laws 4 and 7 are about indentation itself and run once.
export const runs = [];
// Laws 1, 2 and 3 also run indented with the whitespace-free view.
for (const name of Object.keys(laws)) {
  runs.push({ key: name + "/flat", name, shape: same });
  if (name !== "law-4-indentation" && name !== "law-7-formatting-only")
    runs.push({ key: name + "/indented", name, shape: indent });
  if (/^law-[123]-/.test(name))
    runs.push({
      key: name + "/indented-content",
      name,
      shape: indent,
      view: flatten,
    });
}

// The seeds in [from, to] on which a run of a law does not hold. A merge
// that throws is never a listed failure: the error carries its seed and fails
// the test.
export async function failingSeeds(run, from, to) {
  const out = [];
  for (let seed = from; seed <= to; seed++) {
    const g = generate(seed);
    let problems;
    try {
      problems = await laws[run.name]({
        b: run.shape(g.b),
        l: run.shape(g.l),
        r: run.shape(g.r),
        v: run.view,
      });
    } catch (err) {
      throw new Error(
        run.key + " seed " + seed + " threw: " + (err && err.message),
      );
    }
    if (problems.length) out.push(seed);
  }
  return out;
}
