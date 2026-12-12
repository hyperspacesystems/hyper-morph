// corpus-format.mjs: parser and checks for the merge corpus batch files.
import { JSDOM } from "jsdom";
import * as parse5 from "parse5";

export const KINDS = [
  "text-edit",
  "text-insert",
  "text-delete",
  "split-block",
  "join-block",
  "format-inline",
  "attr-change",
  "class-toggle",
  "style-change",
  "form-state",
  "insert-element",
  "delete-element",
  "reorder",
  "move-cross-parent",
  "wrap",
  "unwrap",
  "retag",
  "duplicate",
  "replace-subtree",
  "restructure",
  "reformat",
  "id-change",
  "multi",
  "other",
];
export const ACTORS = ["user", "app", "agent", "editor"];

const dom = new JSDOM(
  "<!DOCTYPE html><html><head></head><body></body></html>",
  { url: "http://localhost/page.html" },
);
const { DOMParser } = dom.window;

export const isWhole = (html) => /^\s*<(!doctype|html)/i.test(html);
export const wrapDoc = (html) =>
  isWhole(html)
    ? html
    : "<!DOCTYPE html><html><head></head><body>" + html + "</body></html>";
export const toDoc = (html) =>
  new DOMParser().parseFromString(wrapDoc(html), "text/html");

export function parseBatch(text, file = "") {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const bases = [];
  const errors = [];
  let base = null;
  let section = null;
  let mode = null;
  const close = () => {
    if (section) {
      section.html = section.lines
        .join("\n")
        .replace(/^\s*\n/, "")
        .replace(/\s+$/, "");
      delete section.lines;
    }
    section = null;
  };
  lines.forEach((line, i) => {
    const n = i + 1;
    let m;
    if ((m = /^=== base:\s*(\S.*)$/.exec(line))) {
      close();
      base = {
        slug: m[1].trim(),
        line: n,
        file,
        meta: {},
        before: null,
        edits: [],
        both: [],
      };
      bases.push(base);
      mode = "base-meta";
      return;
    }
    if (!base) {
      if (line.trim())
        errors.push("line " + n + ': text before the first "=== base:" line');
      return;
    }
    if (/^--- before\s*$/.test(line)) {
      close();
      section = { type: "before", line: n, lines: [] };
      base.before = section;
      mode = "html";
      return;
    }
    if ((m = /^--- edit:\s*(\S.*)$/.exec(line))) {
      close();
      section = {
        type: "edit",
        slug: m[1].trim(),
        line: n,
        meta: {},
        lines: [],
      };
      base.edits.push(section);
      mode = "edit-meta";
      return;
    }
    if ((m = /^--- both:\s*(\S+)\s*\+\s*(\S+)\s*$/.exec(line))) {
      close();
      section = { type: "both", a: m[1], b: m[2], line: n, lines: [] };
      base.both.push(section);
      mode = "html";
      return;
    }
    if (mode === "edit-meta") {
      if (/^---\s*$/.test(line)) {
        mode = "html";
        return;
      }
      if ((m = /^([a-z]+):\s*(.*)$/.exec(line))) {
        section.meta[m[1]] = m[2].trim();
        return;
      }
      if (!line.trim()) return;
      errors.push(
        "line " +
          n +
          ': inside an edit header, expected "key: value" lines and then a line holding only "---" before the HTML',
      );
      mode = "html";
      section.lines.push(line);
      return;
    }
    if (mode === "base-meta") {
      if ((m = /^([a-z]+):\s*(.*)$/.exec(line))) {
        base.meta[m[1]] = m[2].trim();
        return;
      }
      if (!line.trim()) return;
      errors.push(
        "line " +
          n +
          ': inside a base header, expected "key: value" lines and then "--- before"',
      );
      return;
    }
    if (mode === "html") {
      if (/^(--- |=== |---$)/.test(line))
        errors.push(
          "line " +
            n +
            ": a line inside HTML starts with --- or ===, which the format reserves",
        );
      section.lines.push(line);
    }
  });
  close();
  return { bases, errors };
}

const kidsOf = (el) => {
  const parent = el.localName === "template" && el.content ? el.content : el;
  const out = [];
  for (let k = parent.firstElementChild; k; k = k.nextElementSibling)
    out.push(k);
  return out;
};

export function stats(html) {
  const doc = toDoc(html);
  let elements = 0;
  let depth = 0;
  let ids = 0;
  const sids = [];
  const go = (el, d) => {
    elements++;
    if (d > depth) depth = d;
    if (el.hasAttribute("sid"))
      sids.push([el.getAttribute("sid"), el.localName]);
    if (el.hasAttribute("id") || el.hasAttribute("data-id")) ids++;
    for (const k of kidsOf(el)) go(k, d + 1);
  };
  const roots = isWhole(html) ? [doc.documentElement] : kidsOf(doc.body);
  for (const r of roots) go(r, 1);
  for (const el of doc.querySelectorAll("[sid]")) el.removeAttribute("sid");
  for (const t of doc.querySelectorAll("template"))
    for (const el of t.content.querySelectorAll("[sid]"))
      el.removeAttribute("sid");
  return {
    elements,
    depth,
    ids,
    sids,
    canon: doc.documentElement.outerHTML,
    doc,
  };
}

export function parseErrors(html) {
  const errs = [];
  parse5.parse(wrapDoc(html), {
    sourceCodeLocationInfo: true,
    onParseError: (e) => errs.push(e.code + " (line " + e.startLine + ")"),
  });
  return errs;
}

function sourceTagCount(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(
    /<(script|style|textarea|title)\b([^>]*)>[\s\S]*?<\/\1\s*>/gi,
    "<$1>",
  );
  s = s.replace(/="[^"]*"/g, '=""').replace(/='[^']*'/g, "=''");
  return (s.match(/<[a-zA-Z][a-zA-Z0-9:-]*/g) || []).length;
}

const dupes = (list) => [
  ...new Set(list.filter((x, i) => list.indexOf(x) !== i)),
];

/** Check one parsed base. Returns { errors, warnings, info }. */
export function checkBase(base) {
  const errors = [];
  const warnings = [];
  const tags = (base.meta.tags || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const hostile = tags.includes("parser-hostile");
  const minimal = tags.includes("minimal");
  const info = {
    tags,
    hostile,
    minimal,
    noIds: true,
    edits: base.edits.length,
    kinds: [],
    actors: [],
  };
  if (!/^[a-z0-9][a-z0-9-]{3,70}$/.test(base.slug))
    errors.push(
      "base slug must be lowercase letters, digits and hyphens (4 to 70 characters)",
    );
  if (!base.meta.context || base.meta.context.length < 15)
    errors.push(
      'missing "context:" line (one sentence saying what page or app this is)',
    );
  if (!tags.length) errors.push('missing "tags:" line');
  if (!base.before || !base.before.html.trim()) {
    errors.push('missing "--- before" section');
    return { errors, warnings, info };
  }
  const snapshot = (label, html) => {
    if (!html.trim()) {
      errors.push(label + ": empty HTML");
      return null;
    }
    const pe = parseErrors(html);
    if (pe.length && !hostile)
      errors.push(
        label +
          ": HTML parse errors: " +
          pe.slice(0, 3).join("; ") +
          '. Fix the markup, or add the tag "parser-hostile" to the base if the broken markup is the point',
      );
    const st = stats(html);
    const d = dupes(st.sids.map(([id]) => id));
    if (d.length)
      errors.push(
        label +
          ": the same sid is on two elements: " +
          d.slice(0, 4).join(", "),
      );
    if (!isWhole(html) && !hostile) {
      const src = sourceTagCount(html);
      if (src !== st.elements)
        warnings.push(
          label +
            ": " +
            src +
            " tags in the source but " +
            st.elements +
            " elements after parsing. The HTML parser rewrote something (a block inside <p>, nested <a>/<button>/<form>, a table without <tbody>). Fix it, or tag the base parser-hostile if that is the point",
        );
    }
    if (st.ids) info.noIds = false;
    return st;
  };
  const before = snapshot("before", base.before.html);
  if (!before) return { errors, warnings, info };
  const len = base.before.html.length;
  if (!minimal) {
    if (before.elements < 12)
      errors.push(
        "before has only " +
          before.elements +
          ' elements; build a more complex snippet (at least 12), or tag the base "minimal" if being tiny is the point',
      );
    if (before.depth < 4)
      errors.push(
        "before is only " +
          before.depth +
          ' levels deep; nest it at least 4 levels, or tag the base "minimal"',
      );
    if (len < 300)
      errors.push("before is only " + len + " characters; too simple");
  }
  if (len > 3200)
    errors.push(
      "before is " +
        len +
        " characters; keep snippets under 3200 (aim for 500 to 1800)",
    );
  if (before.sids.length < 3)
    errors.push(
      "before has " +
        before.sids.length +
        ' sid attributes; mark at least 3 elements (the items, rows, fields, blocks a person would call "the same thing" after an edit)',
    );
  const beforeSids = new Map(before.sids);
  if (base.edits.length < 6)
    errors.push("has " + base.edits.length + " edits; each base needs 6");
  const seen = new Map();
  const afters = new Map();
  for (const e of base.edits) {
    const label = 'edit "' + e.slug + '"';
    if (!/^[a-z0-9][a-z0-9-]{2,60}$/.test(e.slug))
      errors.push(
        label + ": slug must be lowercase letters, digits and hyphens",
      );
    if (afters.has(e.slug))
      errors.push(label + ": slug used twice in this base");
    const kinds = (e.meta.kind || "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    if (!kinds.length) errors.push(label + ': missing "kind:"');
    const bad = kinds.filter((k) => !KINDS.includes(k));
    if (bad.length)
      errors.push(
        label +
          ": unknown kind " +
          bad.join(", ") +
          ". Use: " +
          KINDS.join(", "),
      );
    if (!ACTORS.includes(e.meta.actor))
      errors.push(label + ': "actor:" must be one of ' + ACTORS.join(", "));
    if (!e.meta.note || e.meta.note.length < 10)
      errors.push(
        label + ': missing "note:" (one sentence saying what happened)',
      );
    info.kinds.push(...kinds);
    info.actors.push(e.meta.actor);
    const st = snapshot(label, e.html);
    if (!st) continue;
    if (e.html.length > 4200)
      errors.push(
        label + ": " + e.html.length + " characters; keep snippets under 4200",
      );
    if (st.canon === before.canon)
      errors.push(
        label +
          ": the HTML is the same as before once parsed (ignoring sid). Every edit must change something",
      );
    if (seen.has(st.canon))
      errors.push(
        label + ': produces the same HTML as edit "' + seen.get(st.canon) + '"',
      );
    seen.set(st.canon, e.slug);
    afters.set(e.slug, st);
    if (
      !kinds.includes("retag") &&
      !kinds.includes("restructure") &&
      !kinds.includes("replace-subtree")
    )
      for (const [id, tag] of st.sids)
        if (beforeSids.has(id) && beforeSids.get(id) !== tag)
          warnings.push(
            label +
              ": sid " +
              id +
              " is a <" +
              beforeSids.get(id) +
              "> before and a <" +
              tag +
              '> after. If the tag really changed, add kind "retag"; otherwise the sid is on the wrong element',
          );
    if (
      !st.sids.some(([id]) => beforeSids.has(id)) &&
      !kinds.includes("replace-subtree")
    )
      warnings.push(
        label +
          ": no sid from before appears after. Keep each sid on the element that is still the same thing",
      );
  }
  if (!base.both.length)
    errors.push(
      'missing a "--- both: a + b" section (the expected result of two independent edits applied together)',
    );
  for (const b of base.both) {
    const label = 'both "' + b.a + " + " + b.b + '"';
    if (!afters.has(b.a) || !afters.has(b.b)) {
      errors.push(label + ": names an edit slug that this base does not have");
      continue;
    }
    if (b.a === b.b) errors.push(label + ": needs two different edits");
    const st = snapshot(label, b.html);
    if (!st) continue;
    if (st.canon === before.canon) errors.push(label + ": same as before");
    if (
      st.canon === afters.get(b.a).canon ||
      st.canon === afters.get(b.b).canon
    )
      errors.push(
        label +
          ": identical to one of its two edits; it must contain both changes",
      );
  }
  return { errors, warnings, info };
}
