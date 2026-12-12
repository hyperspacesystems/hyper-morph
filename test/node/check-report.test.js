import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, doc } from "./lib/dom.js";
import { lockstepMap } from "../lib/differential-observe.js";
import { mergeDocument, morphDocument, morphElement } from "../../src/index.js";
import { counters } from "../../src/check.js";

// A known engine fault with no conflict (a number neither side wrote, which
// Milestone 3 fixes): when it is fixed, replace this input with the next
// entry of test/corpus/known-failures.json that the check still reports.
// A merge the check still flags (reproduction R7, a Milestone 4 known
// failure): both radios end up checked. Swap it for the next known failure
// the check reports once Milestone 4 fixes R7.
const BREAKS_PAGE = {
  name: "each tab gives a different item the same new id",
  base: "<ul><li>a</li><li>b</li><li>c</li></ul>",
  local: '<ul><li id="pick">a</li><li>b</li><li>c</li></ul>',
  remote: '<ul><li>a</li><li>b</li><li id="pick">c</li></ul>',
};

// Reproduction R16: two values over one number; one lands whole on purpose.
const SILENT_PICK = {
  base: "<p>Total 31.4 km</p>",
  local: "<p>Total 35.4 km</p>",
  remote: "<p>Total 31.8 km</p>",
};

// Reproductions R1 to R6 (test/corpus/reproductions.json), written here so
// this file needs no corpus file.
const CASES = [
  {
    name: "R1 indented list: local appends an item, remote moves the last item to the top",
    base: "<ol>\n  <li>Alpha one</li>\n  <li>Bravo two</li>\n  <li>Charlie three</li>\n</ol>",
    local:
      "<ol>\n  <li>Alpha one</li>\n  <li>Bravo two</li>\n  <li>Charlie three</li>\n  <li>Delta four</li>\n</ol>",
    remote:
      "<ol>\n  <li>Charlie three</li>\n  <li>Alpha one</li>\n  <li>Bravo two</li>\n</ol>",
  },
  {
    name: "R2 indented list: local deletes the middle item, remote moves the last item to the top",
    base: "<ol>\n  <li>Alpha one</li>\n  <li>Bravo two</li>\n  <li>Charlie three</li>\n</ol>",
    local: "<ol>\n  <li>Alpha one</li>\n  <li>Charlie three</li>\n</ol>",
    remote:
      "<ol>\n  <li>Charlie three</li>\n  <li>Alpha one</li>\n  <li>Bravo two</li>\n</ol>",
  },
  {
    name: "R3 indented list: local inserts an item after the middle item, remote deletes the middle item",
    base: "<ul>\n  <li>Alpha one</li>\n  <li>Bravo two</li>\n  <li>Charlie three</li>\n</ul>",
    local:
      "<ul>\n  <li>Alpha one</li>\n  <li>Bravo two</li>\n  <li>Delta four</li>\n  <li>Charlie three</li>\n</ul>",
    remote: "<ul>\n  <li>Alpha one</li>\n  <li>Charlie three</li>\n</ul>",
  },
  {
    name: "R4 indented section: local wraps two figures in a div, remote edits one caption",
    base: '<section>\n  <p>Intro text here</p>\n  <figure><img src="one.jpg"><figcaption>one caption text</figcaption></figure>\n  <figure><img src="two.jpg"><figcaption>two caption text</figcaption></figure>\n  <p>Outro text here</p>\n</section>',
    local:
      '<section>\n  <p>Intro text here</p>\n  <div class="gallery">\n  <figure><img src="one.jpg"><figcaption>one caption text</figcaption></figure>\n  <figure><img src="two.jpg"><figcaption>two caption text</figcaption></figure>\n  </div>\n  <p>Outro text here</p>\n</section>',
    remote:
      '<section>\n  <p>Intro text here</p>\n  <figure><img src="one.jpg"><figcaption>one caption text edited</figcaption></figure>\n  <figure><img src="two.jpg"><figcaption>two caption text</figcaption></figure>\n  <p>Outro text here</p>\n</section>',
  },
  {
    name: "R5 local deletes a card, remote only re-indents the file with tabs",
    base: '<main>\n  <div class="card">\n    <h3>Title one</h3>\n    <p>Body text one</p>\n  </div>\n  <div class="card">\n    <h3>Title two</h3>\n    <p>Body text two</p>\n  </div>\n</main>',
    local:
      '<main>\n  <div class="card">\n    <h3>Title two</h3>\n    <p>Body text two</p>\n  </div>\n</main>',
    remote:
      '<main>\n\t<div class="card">\n\t\t<h3>Title one</h3>\n\t\t<p>Body text one</p>\n\t</div>\n\t<div class="card">\n\t\t<h3>Title two</h3>\n\t\t<p>Body text two</p>\n\t</div>\n</main>',
  },
  {
    name: "R6 local changes ul to ol, remote edits one item",
    base: "<ul><li>Alpha one</li><li>Bravo two</li></ul>",
    local: "<ol><li>Alpha one</li><li>Bravo two</li></ol>",
    remote: "<ul><li>Alpha one</li><li>Bravo two edited</li></ul>",
  },
];

async function merge(base, local, remote, options = {}) {
  const live = parse(doc(local));
  const report = await mergeDocument(
    Object.assign({ live, base: doc(base), remote: doc(remote) }, options),
  );
  return { report, body: live.body.innerHTML };
}

test("the check is on by default", async () => {
  const { report, body } = await merge(
    "<p>Hello world</p><ul><li>One</li></ul>",
    "<p>Hello big world</p><ul><li>One</li></ul>",
    "<p>Hello world</p><ul><li>One</li><li>Two</li></ul>",
  );
  assert.equal(body, "<p>Hello big world</p><ul><li>One</li><li>Two</li></ul>");
  assert.equal(report.check.ok, true);
  assert.deepEqual(report.check.failures, []);
  assert.equal(typeof report.check.ms, "number");
});

test("check: false leaves the report without a check field", async () => {
  const { report } = await merge("<p>a</p>", "<p>a b</p>", "<p>a c</p>", {
    check: false,
  });
  assert.ok(!("check" in report));
});

test("check: 'yes' throws a TypeError", () => {
  assert.throws(
    () =>
      mergeDocument({
        live: parse(doc("<p>a</p>")),
        base: doc("<p>a</p>"),
        remote: doc("<p>b</p>"),
        check: "yes",
      }),
    { name: "TypeError", message: "check must be a boolean" },
  );
});

test("a host change in beforeApply is not the engine's fault", async () => {
  const { report, body } = await merge(
    "<p>Keep one</p><p>Drop two</p>",
    "<p>Keep one edited</p><p>Drop two</p>",
    "<p>Keep one</p><p>Drop two</p><p>Three</p>",
    {
      beforeApply(d) {
        // The unchanged paragraph is an empty stand-in in the merged
        // document, so it is found by position, not by its text.
        d.body.querySelectorAll("p")[1].remove();
      },
    },
  );
  assert.ok(!body.includes("Drop two"), body);
  assert.equal(report.check.ok, true);
});

test("a merge that breaks the page is reported", async () => {
  const c = BREAKS_PAGE;
  const { report } = await merge(c.base, c.local, c.remote);
  assert.equal(report.check.ok, false);
  assert.ok(
    report.check.failures.some((f) => f.kind === "duplicate-id"),
    JSON.stringify(report.check.failures),
  );
});

test("a silent pick between two values is no failure", async () => {
  const c = SILENT_PICK;
  const { report } = await merge(c.base, c.local, c.remote);
  assert.ok(report.decisions.some((d) => d.detail === "single-value"));
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("a clean tab that ends on the saved version passes without a tree walk", async () => {
  const base = "<p>Hello world</p><ul><li>One</li></ul>";
  const remote = "<p>Hello world</p><ul><li>One</li><li>Two</li></ul>";
  let before = counters.bags;
  const a = await merge(base, base, remote);
  assert.equal(a.report.check.ok, true);
  assert.equal(counters.bags, before, "base identical to local");

  before = counters.bags;
  const live = parse(doc(base));
  const cap = parse(doc(base));
  const lock = lockstepMap(cap.documentElement, live.documentElement);
  const b = await mergeDocument({
    live,
    base: cap,
    local: { root: cap.documentElement, toLive: (n) => lock.get(n) || null },
    remote: doc(remote),
    fastPath: true,
  });
  assert.equal(b.check.ok, true);
  assert.equal(b.stats.fastPathAttempted, 1);
  assert.equal(counters.bags, before, "base root is the local root");

  before = counters.bags;
  const c = await morphDocument(parse(doc(base)), doc(remote));
  assert.equal(c.check.ok, true);
  assert.equal(counters.bags, before, "two-way");
});

test("the page is the same with the check on and off", async () => {
  for (const c of CASES) {
    const on = await merge(c.base, c.local, c.remote, { check: true });
    const off = await merge(c.base, c.local, c.remote, { check: false });
    assert.equal(on.body, off.body, c.name);
    assert.ok("check" in on.report && !("check" in off.report), c.name);
  }
});

test("morphElement reports the check for a children morph and for a removal", async () => {
  const page = parse(doc("<ul><li>One</li><li>Local</li></ul><p>Gone</p>"));
  const ul = page.querySelector("ul");
  const kids = await morphElement(ul, "<li>One</li><li>Two</li>", {
    children: true,
    base: "<li>One</li>",
  });
  assert.equal(kids.check.ok, true, JSON.stringify(kids.check));
  const removed = await morphElement(page.querySelector("p"), "");
  assert.deepEqual(removed.check, { ok: true, ms: 0, failures: [] });
  assert.equal(page.querySelector("p"), null);
});

test("a root-aware ignore predicate sees the merged root as a root", async () => {
  const page = parse(
    doc('<section class="island"><p>Alpha local</p><p>Beta</p></section>'),
  );
  const report = await morphElement(
    page.querySelector("section"),
    '<section class="island"><p>Alpha</p><p>Beta</p><p>Gamma</p></section>',
    {
      base: '<section class="island"><p>Alpha</p><p>Beta</p></section>',
      ignore: (el, isRoot) => !isRoot && el.matches(".island"),
    },
  );
  assert.equal(report.check.ok, true, JSON.stringify(report.check));
});

test("an edit inside a template is not a clean tab", async () => {
  const base =
    '<template id="row"><li>Default item</li></template><p>Hello</p>';
  const live = parse(doc(base));
  live.querySelector("template").content.firstChild.textContent = "Custom item";
  const report = await mergeDocument({
    live,
    base: doc(base),
    remote: doc(
      '<template id="row"><li>Default item</li></template><p>Hello there</p>',
    ),
  });
  assert.equal(report.check.ok, true, JSON.stringify(report.check));
});

test("a two-way morph that merges a JSON script is counted, not judged clean", async () => {
  const live = parse(
    doc(
      '<p>Hello</p><script type="application/json" merge="state">{"a":1,"localOnly":2}</script>',
    ),
  );
  const report = await morphDocument(
    live,
    doc(
      '<p>Hello world</p><script type="application/json" merge="state">{"a":3}</script>',
    ),
    { scripts: { execute: false } },
  );
  assert.equal(report.check.ok, true, JSON.stringify(report.check));
});

test("judge passes opaque and attributeMerge to the check", async () => {
  const live = parse(
    doc('<div data-o=""><p>Live only</p></div><div data-tags="a b">x</div>'),
  );
  const report = await mergeDocument({
    live,
    base: doc('<div data-o=""></div><div data-tags="a">x</div>'),
    remote: doc('<div data-o=""></div><div data-tags="a c">x</div>'),
    opaque: (el) => el.hasAttribute("data-o"),
    attributeMerge: (el, name) => (name === "data-tags" ? "tokens" : null),
  });
  assert.equal(
    live.querySelector("[data-tags]").getAttribute("data-tags"),
    "a b c",
  );
  assert.equal(report.check.ok, true, JSON.stringify(report.check));
});

test("a vetoed removal in apply is not judged: the check ran before apply", async () => {
  const { report, body } = await merge(
    "<p>Keep one</p><p>Drop two</p>",
    "<p>Keep one edited</p><p>Drop two</p>",
    "<p>Keep one</p>",
    { hooks: { beforeNodeRemoved: () => false } },
  );
  assert.ok(body.includes("Drop two"), body);
  assert.equal(report.check.ok, true, JSON.stringify(report.check));
});
