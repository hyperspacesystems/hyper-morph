import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, doc } from "./lib/dom.js";
import { checkMerge, explainCheck, counters } from "../../src/check.js";

const root = (body) => parse(doc(body)).documentElement;
const args = (b, l, r, o, extra = {}) =>
  Object.assign(
    {
      base: root(b),
      local: root(l),
      remote: root(r),
      merged: root(o),
      conflicts: [],
      decisions: [],
      clean: false,
      localDiverged: true,
    },
    extra,
  );
const keys = (a) =>
  explainCheck(a)
    .map((f) => f.kind + " " + f.key)
    .sort();

const B1 = "<p>Hello world</p><ul><li>One</li></ul>";
const L1 = "<p>Hello big world</p><ul><li>One</li></ul>";
const R1 = "<p>Hello world</p><ul><li>One</li><li>Two</li></ul>";

test("disjoint edits pass", () => {
  const res = checkMerge(
    args(B1, L1, R1, "<p>Hello big world</p><ul><li>One</li><li>Two</li></ul>"),
  );
  assert.deepEqual(res, { ok: true, failures: [] });
});

test("a word one side added and the result lacks is lost", () => {
  const a = args(
    B1,
    L1,
    R1,
    "<p>Hello world</p><ul><li>One</li><li>Two</li></ul>",
  );
  assert.deepEqual(keys(a), ["lost w:big"]);
  assert.deepEqual(checkMerge(a).failures, [
    { kind: "lost", what: "word", count: 1 },
  ]);
});

test("an item present twice is extra", () => {
  assert.deepEqual(
    keys(
      args(
        B1,
        B1,
        R1,
        "<p>Hello world</p><ul><li>One</li><li>Two</li><li>Two</li></ul>",
      ),
    ),
    ["extra e:li", "extra w:Two"],
  );
});

test("both sides add the same word: one or two added copies pass, three fail", () => {
  const b = "<p>Hi there</p>",
    l = "<p>Hi there there</p>",
    r = "<p>Hi there there</p>";
  assert.deepEqual(keys(args(b, l, r, "<p>Hi there there</p>")), []);
  assert.deepEqual(keys(args(b, l, r, "<p>Hi there there there</p>")), []);
  assert.deepEqual(keys(args(b, l, r, "<p>Hi there there there there</p>")), [
    "extra w:there",
  ]);
  assert.deepEqual(keys(args(b, l, r, "<p>Hi there</p>")), ["lost w:there"]);
});

test("a delete by one side must not come back", () => {
  const b = "<ul><li>One</li><li>Two</li></ul>";
  assert.deepEqual(keys(args(b, "<ul><li>One</li></ul>", b, b)), [
    "extra e:li",
    "extra w:Two",
  ]);
});

test("a text conflict excuses its own words and nothing else", () => {
  const a = args(
    "<p>the lazy dog</p><p>Keep this</p>",
    "<p>the LAZY dog</p><p>Keep this</p>",
    "<p>the sleepy dog</p><p>Keep this</p>",
    "<p>the dog</p><p>Keep</p>",
  );
  assert.deepEqual(keys(a), ["lost w:LAZY", "lost w:sleepy", "lost w:this"]);
  a.conflicts = [
    {
      kind: "text",
      base: "the lazy dog",
      local: "the LAZY dog",
      remote: "the sleepy dog",
      resolved: "the sleepy dog",
    },
  ];
  assert.deepEqual(keys(a), ["lost w:this"]);
});

test("a structure conflict excuses its own subtree only", () => {
  const a = args(
    "<ul><li>One</li><li>Two</li></ul><p>Tail text</p>",
    "<ul><li>One</li><li>Two changed</li></ul><p>Tail text</p>",
    "<ul><li>One</li></ul><p>Tail text</p>",
    "<ul><li>One</li></ul><p>Tail</p>",
  );
  assert.deepEqual(keys(a), ["lost w:changed", "lost w:text"]);
  a.conflicts = [
    {
      kind: "structure",
      detail: "edit-beats-delete",
      recovery: {
        subject: {
          base: [[1, 0, 1]],
          local: [[1, 0, 1]],
          remote: [],
          merged: [],
        },
      },
    },
  ];
  assert.deepEqual(keys(a), ["lost w:text"]);
});

test("class tokens and style declarations count one by one", () => {
  assert.deepEqual(
    keys(
      args(
        '<p class="a" style="color: red">x</p>',
        '<p class="a b" style="color: red; margin: 0">x</p>',
        '<p class="a c" style="color: red">x</p>',
        '<p class="a c" style="color:red">x</p>',
      ),
    ),
    ["lost a:p.b", "lost a:p{margin:0}"],
  );
});

test("a boolean attribute spelled differently is the same", () => {
  const b = '<input type="checkbox" checked><p>x</p>';
  assert.deepEqual(
    keys(
      args(
        b,
        '<input type="checkbox" checked><p>x y</p>',
        '<input type="checkbox" checked="checked"><p>x</p>',
        '<input type="checkbox" checked="checked"><p>x y</p>',
      ),
    ),
    [],
  );
});

test("ignored and remote-wins regions are not counted", () => {
  const b =
    '<div class="skip"><p>Alpha</p></div><div class="rw"><p>Beta</p></div><p>Out</p>';
  const a = args(
    b,
    '<div class="skip"><p>Alpha local</p></div><div class="rw"><p>Beta local</p></div><p>Out</p>',
    b,
    '<div class="skip"></div><div class="rw"><p>Beta</p></div><p>Out</p>',
  );
  assert.notDeepEqual(keys(a), []);
  a.rules = {
    ignored: (el) => el.classList.contains("skip"),
    remoteWins: (el) => el.classList.contains("rw"),
  };
  assert.deepEqual(keys(a), []);
});

test("an opaque element counts once and hides its inside", () => {
  const b = '<div data-o=""></div><p>x</p>';
  const rules = { opaque: (el) => el.hasAttribute("data-o") };
  const l = '<div data-o=""><p>Live only</p></div><p>x y</p>';
  assert.deepEqual(
    keys(args(b, l, b, '<div data-o=""></div><p>x y</p>', { rules })),
    [],
  );
  assert.deepEqual(keys(args(b, l, b, "<p>x y</p>", { rules })), [
    "lost a:div[data-o=]",
    "lost e:div",
  ]);
});

test("an unchanged subtree is counted from its twin", () => {
  const section = "<section><h2>Title</h2><p>Body words</p></section>";
  const a = args(
    section,
    section + "<p>New</p>",
    section,
    "<section></section><p>New</p>",
  );
  assert.ok(keys(a).length > 2, "without expand the stand-in loses its words");
  const twin = a.remote.querySelector("section");
  a.rules = {
    expand: (el) =>
      el.ownerDocument === a.merged.ownerDocument && el.localName === "section"
        ? twin
        : null,
  };
  assert.deepEqual(keys(a), []);
});

test("duplicate id", () => {
  const k = keys(
    args(
      '<p id="x">A</p>',
      '<p id="x">A</p><p>B</p>',
      '<p id="x">A changed</p>',
      '<p id="x">A changed</p><p id="x">A</p><p>B</p>',
    ),
  );
  assert.ok(k.includes("duplicate-id #:id=x"), k.join(", "));
});

test("several chosen, and a multiple select is never counted", () => {
  const radios = (on) =>
    ["a", "b", "c"]
      .map(
        (v) =>
          '<input type="radio" name="t" value="' +
          v +
          '"' +
          (on.includes(v) ? " checked" : "") +
          ">",
      )
      .join("");
  const k = keys(args(radios("a"), radios("b"), radios("c"), radios("bc")));
  assert.ok(k.includes("several-chosen c:r|0|t"), k.join(", "));
  const sel = (on) =>
    "<select multiple>" +
    ["a", "b", "c"]
      .map(
        (v) =>
          "<option" +
          (on.includes(v) ? " selected" : "") +
          ">" +
          v +
          "</option>",
      )
      .join("") +
    "</select>";
  const m = keys(args(sel("a"), sel("ab"), sel("ac"), sel("abc")));
  assert.ok(!m.some((x) => x.startsWith("several-chosen")), m.join(", "));
});

test("clean tab that diverged", () => {
  const before = counters.bags;
  assert.deepEqual(checkMerge({ clean: true, localDiverged: true }), {
    ok: false,
    failures: [{ kind: "clean-differs", what: "page", count: 1 }],
  });
  assert.deepEqual(checkMerge({ clean: true, localDiverged: false }), {
    ok: true,
    failures: [],
  });
  assert.equal(counters.bags, before, "a clean tab walks no tree");
});

test("a children-only check leaves the root element and its attributes out", () => {
  const el = (body) => parse(doc(body)).body.firstElementChild;
  const a = {
    base: el('<div class="a"><p>One</p></div>'),
    local: el('<div class="a"><p>One</p><p>Two</p></div>'),
    remote: el('<div class="b"><p>One</p></div>'),
    merged: el('<div class="a"><p>One</p><p>Two</p></div>'),
    conflicts: [],
    clean: false,
    localDiverged: true,
  };
  assert.deepEqual(keys(a), ["extra a:div.a", "lost a:div.b"]);
  assert.deepEqual(keys(Object.assign({}, a, { childrenOnly: true })), []);
});

test("failures carry no page content", () => {
  const res = checkMerge(
    args(
      '<x-widget id="secret-id" class="classified"><p>Zebrafish</p></x-widget>',
      '<x-widget id="secret-id" class="classified"><p>Zebrafish</p></x-widget><p>Okapi</p>',
      '<x-widget id="secret-id" class="classified"><p>Zebrafish</p></x-widget>',
      '<x-widget id="secret-id"></x-widget><x-widget id="secret-id"></x-widget>',
    ),
  );
  assert.equal(res.ok, false);
  const text = JSON.stringify(res.failures);
  for (const s of [
    "secret-id",
    "classified",
    "Zebrafish",
    "Okapi",
    "x-widget",
    "w:",
    "e:",
    "a:",
  ])
    assert.ok(!text.includes(s), s + " leaked: " + text);
  for (const f of res.failures)
    assert.deepEqual(Object.keys(f).sort(), ["count", "kind", "what"]);
});

test("adjacent text nodes are read as one text", () => {
  const a = args(
    "<p>Hello world</p>",
    "<p>Hello world</p><p>Two</p>",
    "<p>Hello world</p>",
    "<p>Hello world</p><p>Two</p>",
  );
  a.local.querySelector("p").firstChild.splitText(3);
  assert.deepEqual(keys(a), []);
});

test("a number neither side wrote is caught; a conflict on part of a number excuses it", () => {
  assert.deepEqual(
    keys(
      args(
        "<p>Total: $10.00</p>",
        "<p>Total: $12.00</p>",
        "<p>Total: $10.50</p>",
        "<p>Total: $12.50</p>",
      ),
    ),
    ["extra w:12.50", "lost w:10.50", "lost w:12.00"],
  );
  const a = args(
    "<p>Total: $171.50</p>",
    "<p>Total: $133.50</p>",
    "<p>Total: $211.50</p>",
    "<p>Total: $211.50</p>",
  );
  assert.deepEqual(keys(a), ["lost w:133.50"]);
  a.conflicts = [
    { kind: "text", base: "171", local: "133", remote: "211", resolved: "211" },
  ];
  assert.deepEqual(keys(a), []);
});

test("an inline text conflict excuses the markup in its fragments", () => {
  const a = args(
    "<p>Status is pending now.</p>",
    '<p>Status is <span class="badge">approved</span> <img src="cat.png"> now.</p>',
    "<p>Status is rejected now.</p>",
    "<p>Status is rejected now.</p>",
  );
  assert.deepEqual(keys(a), [
    "lost a:img[src=cat.png]",
    "lost e:img",
    "lost w:approved",
  ]);
  a.conflicts = [
    {
      kind: "text",
      base: "pending",
      local: '<span class="badge">approved</span> <img src="cat.png">',
      remote: "rejected",
      resolved: "rejected",
      range: [10, 18],
    },
  ];
  assert.deepEqual(keys(a), []);
});

test("a plain text conflict keeps angle brackets as text, and a comment conflict excuses nothing", () => {
  const a = args(
    "<textarea>placeholder</textarea><p>Keep secret</p>",
    "<textarea>Use <button> or <alice></textarea><p>Keep secret</p>",
    "<textarea>Plain remote</textarea><p>Keep secret</p>",
    "<textarea>Plain remote</textarea><p>Keep</p>",
  );
  a.conflicts = [
    {
      kind: "text",
      base: "placeholder",
      local: "Use <button> or <alice>",
      remote: "Plain remote",
      resolved: "Plain remote",
      recovery: {
        subject: {
          nodeType: 3,
          base: [[1, 0, 0]],
          local: [],
          remote: [],
          merged: [],
        },
        text: { encoding: "plain" },
      },
    },
    {
      kind: "text",
      base: "a",
      local: "secret",
      remote: "b",
      resolved: "b",
      recovery: {
        subject: { nodeType: 8, base: [], local: [], remote: [], merged: [] },
      },
    },
  ];
  assert.deepEqual(keys(a), ["lost w:secret"]);
});

test("an order-only conflict excuses nothing", () => {
  const a = args(
    "<h1>Title</h1><p>One</p><p>Two</p>",
    "<h1>Title</h1><p>Two</p><p>One</p>",
    "<h1>Title</h1><p>Two</p><p>One</p>",
    "<p>Two</p><p>One</p>",
  );
  a.conflicts = [
    {
      kind: "structure",
      detail: "both-reordered",
      recovery: {
        subject: { base: [[1]], local: [[1]], remote: [[1]], merged: [[1]] },
      },
    },
  ];
  assert.deepEqual(keys(a), ["lost e:h1", "lost w:Title"]);
});

test("an attribute conflict excuses that attribute on that tag only", () => {
  const a = args(
    '<a href="/a" title="x">Link</a><p class="k">p</p>',
    '<a href="/b" title="x">Link</a><p class="k">p</p>',
    '<a href="/c" title="x">Link</a><p class="k">p</p>',
    '<a href="/c" title="x">Link</a><p>p</p>',
  );
  a.conflicts = [
    {
      kind: "attr",
      name: "href",
      base: "/a",
      local: "/b",
      remote: "/c",
      resolved: "/c",
      recovery: {
        subject: { base: [[1, 0]], local: [], remote: [], merged: [] },
      },
    },
  ];
  assert.deepEqual(keys(a), ["lost a:p.k"]);
});

test("formatting marks split or joined by a text merge are not counted", () => {
  assert.deepEqual(
    keys(
      args(
        '<p>x <b class="k">Alpha Beta</b> y</p>',
        '<p>x <b class="k">Alpha</b> Beta y</p>',
        '<p>x <b class="k">Alpha Beta Gamma</b> y</p>',
        '<p>x <b class="k">Alpha</b> Beta<b class="k"> Gamma</b> y</p>',
      ),
    ),
    [],
  );
});

test("attributeMerge: tokens count one by one, max is not counted", () => {
  const rules = {
    attributeMerge: (el, name) =>
      name === "data-tags" ? "tokens" : name === "data-rev" ? "max" : null,
  };
  assert.deepEqual(
    keys(
      args(
        '<div data-tags="a" data-rev="1">x</div>',
        '<div data-tags="a b" data-rev="2">x</div>',
        '<div data-tags="a c" data-rev="5">x</div>',
        '<div data-tags="a b c" data-rev="5">x</div>',
        { rules },
      ),
    ),
    [],
  );
});

test("a repeated class token or style property counts once", () => {
  assert.deepEqual(
    keys(
      args(
        '<div class="btn btn" style="color: red; color: blue">x</div>',
        '<div class="btn btn primary" style="color: red; color: blue; margin: 0">x</div>',
        '<div class="btn btn large" style="color: red; color: blue; padding: 4px">x</div>',
        '<div class="btn primary large" style="color: blue; margin: 0; padding: 4px">x</div>',
      ),
    ),
    [],
  );
});

test("a single select with two chosen options is several chosen; template, form attribute and empty name are scoped", () => {
  const sel = (on) =>
    "<select>" +
    ["a", "b", "c"]
      .map(
        (v) =>
          "<option" +
          (on.includes(v) ? " selected" : "") +
          ">" +
          v +
          "</option>",
      )
      .join("") +
    "</select>";
  assert.ok(
    keys(args(sel("a"), sel("b"), sel("c"), sel("bc"))).includes(
      "several-chosen c:s|1",
    ),
  );
  const tpl =
    '<form><input type="radio" name="o" value="a" checked><template><input type="radio" name="o" value="t" checked></template></form>';
  assert.deepEqual(keys(args(tpl, tpl, tpl, tpl)), []);
  const owned = (one, two) =>
    '<form id="f1"></form><form id="f2"></form><input type="radio" form="f1" name="x" value="1"' +
    (one ? " checked" : "") +
    '><input type="radio" form="f2" name="x" value="2"' +
    (two ? " checked" : "") +
    ">";
  assert.ok(
    !keys(args(owned(0, 0), owned(1, 0), owned(0, 1), owned(1, 1))).some((k) =>
      k.startsWith("several"),
    ),
  );
  const empty = (on) =>
    ["a", "b"]
      .map(
        (v) =>
          '<input type="radio" name="" value="' +
          v +
          '"' +
          (on === v ? " checked" : "") +
          ">",
      )
      .join("");
  assert.ok(
    !keys(
      args(empty(""), empty("a"), empty("b"), empty("a") + empty("b")),
    ).some((k) => k.startsWith("several")),
  );
});

test("a kept-beside decision excuses extra content only, never a lost row", () => {
  const b = "<ul><li>Flour 12 kg</li><li>Tea 4 box</li></ul>";
  const l = "<ul><li>Flour 12 kg</li><li>Tea 4 box</li><li>Salt 9 kg</li></ul>";
  const r =
    "<table><tbody><tr><td>Flour</td><td>12 kg</td></tr><tr><td>Tea</td><td>4 box</td></tr></tbody></table>";
  const kept = (o) => {
    const a = args(b, l, r, o);
    a.decisions = [
      {
        kind: "insert",
        detail: "kept-beside-rebuild",
        el: a.merged.querySelector("ul"),
        base: a.base.querySelector("ul"),
      },
    ];
    return a;
  };
  const good =
    "<table><tbody><tr><td>Flour</td><td>12 kg</td></tr><tr><td>Tea</td><td>4 box</td></tr></tbody></table><ul><li>Salt 9 kg</li></ul>";
  assert.deepEqual(keys(kept(good)), []);
  const lostRow =
    "<table><tbody><tr><td>Tea</td><td>4 box</td></tr></tbody></table><ul><li>Salt 9 kg</li></ul>";
  assert.ok(keys(kept(lostRow)).includes("lost w:Flour"));
});

test("a bulk-change delete excuses only what the change added to that row", () => {
  const b = "<ul><li>Flour box</li><li>Tea box</li><li>Salt box</li></ul>";
  const l = "<ul><li>Flour box</li><li>Salt box</li></ul>";
  const r =
    "<ul><li>Flour box <i>kg</i></li><li>Tea box <i>kg</i></li><li>Salt box <i>kg</i></li></ul>";
  const dropped = (o) => {
    const a = args(b, l, r, o);
    a.decisions = [
      {
        kind: "remove",
        detail: "delete-beats-bulk-change",
        base: a.base.querySelectorAll("li")[1],
        edited: a.remote.querySelectorAll("li")[1],
      },
    ];
    return a;
  };
  assert.deepEqual(
    keys(
      dropped(
        "<ul><li>Flour box <i>kg</i></li><li>Salt box <i>kg</i></li></ul>",
      ),
    ),
    [],
  );
  assert.ok(
    keys(
      dropped("<ul><li>Flour <i>kg</i></li><li>Salt box <i>kg</i></li></ul>"),
    ).includes("lost w:box"),
  );
});
