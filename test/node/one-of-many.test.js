import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, doc } from "./lib/dom.js";
import { mergeDocument } from "../../src/index.js";

async function merge(base, local, remote, opts = {}) {
  const live = parse(doc(local));
  const report = await mergeDocument({
    live,
    base: parse(doc(base)),
    remote: parse(doc(remote)),
    ...opts,
  });
  return { body: live.body.innerHTML, report };
}
const picks = (report) =>
  report.decisions.filter((d) => d.detail === "one-of-many");

const radio = (v) =>
  ["light", "dark", "system"]
    .map(
      (x) =>
        `<label><input type="radio" name="theme" value="${x}"${x === v ? " checked" : ""}> ${x}</label>`,
    )
    .join("");

test("two tabs pick different radio buttons: one stays picked, the saved pick wins, nothing listed", async () => {
  const { body, report } = await merge(
    radio("light"),
    radio("dark"),
    radio("system"),
  );
  assert.equal((body.match(/checked/g) || []).length, 1, body);
  assert.match(body, /value="system" checked/);
  assert.equal(report.conflicts.length, 0);
  assert.equal(picks(report).length, 1);
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("under conflicts: local the tab's own pick wins", async () => {
  const { body } = await merge(radio("light"), radio("dark"), radio("system"), {
    conflicts: "local",
  });
  assert.equal((body.match(/checked/g) || []).length, 1, body);
  assert.match(body, /value="dark" checked/);
});

test("a single select keeps one selected option", async () => {
  const sel = (i) =>
    "<select>" +
    ["a", "b", "c"]
      .map((x, j) => `<option${i === j ? " selected" : ""}>${x}</option>`)
      .join("") +
    "</select>";
  const { body, report } = await merge(sel(0), sel(1), sel(2));
  assert.equal((body.match(/selected/g) || []).length, 1, body);
  assert.match(body, /selected="">c/);
  assert.equal(report.conflicts.length, 0);
});

const tabs = (i, cls = "tab") =>
  "<nav>" +
  ["One", "Two", "Three"]
    .map((x, j) => {
      const c = [cls, i === j ? "active" : ""].filter(Boolean).join(" ");
      return c ? `<a class="${c}">${x}</a>` : `<a>${x}</a>`;
    })
    .join("") +
  "</nav>";

test("two tabs activate different tabs: one active tab", async () => {
  const { body, report } = await merge(tabs(0), tabs(1), tabs(2));
  assert.equal(body, tabs(2));
  assert.equal(report.conflicts.length, 0);
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("a tab losing its only class keeps no empty class attribute", async () => {
  const { body } = await merge(tabs(0, ""), tabs(1, ""), tabs(2, ""));
  assert.equal(body, tabs(2, ""));
});

test("two hidden panels: one panel stays visible", async () => {
  const panels = (i) =>
    "<div>" +
    [1, 2, 3]
      .map((n, j) => `<section${i === j ? "" : " hidden"}>Panel ${n}</section>`)
      .join("") +
    "</div>";
  const { body } = await merge(panels(0), panels(1), panels(2));
  assert.equal(body, panels(2).replaceAll(" hidden>", ' hidden="">'));
});

test("a list where each tab marks one more item done keeps both marks", async () => {
  const list = (done) =>
    "<ul>" +
    ["a", "b", "c"]
      .map((x, j) => `<li${done.includes(j) ? ' class="done"' : ""}>${x}</li>`)
      .join("") +
    "</ul>";
  const { body } = await merge(list([0]), list([0, 1]), list([0, 2]));
  assert.equal(body, list([0, 1, 2]));
});

test("renumbered positions are not one of many", async () => {
  const items = (order) =>
    "<ol>" +
    order.map((x, j) => `<li data-pos="${j + 1}">${x}</li>`).join("") +
    "</ol>";
  const base = items(["a", "b", "c"]);
  const { report } = await merge(
    base,
    items(["b", "a", "c"]),
    items(["a", "c", "b"]),
  );
  assert.equal(picks(report).length, 0);
});

test("merge-literal on the group, or guess: false, turns the sibling guess off", async () => {
  const lit = (s) => s.replace("<nav>", "<nav merge-literal>");
  const a = await merge(lit(tabs(0)), lit(tabs(1)), lit(tabs(2)));
  assert.equal((a.body.match(/active/g) || []).length, 2, a.body);
  const b = await merge(tabs(0), tabs(1), tabs(2), {
    guess: { oneOfMany: false },
  });
  assert.equal((b.body.match(/active/g) || []).length, 2, b.body);
  const c = await merge(tabs(0), tabs(1), tabs(2), { guess: false });
  assert.equal((c.body.match(/active/g) || []).length, 2, c.body);
});

test("radio groups follow HTML's rule even with every guess off", async () => {
  const { body } = await merge(radio("light"), radio("dark"), radio("system"), {
    guess: false,
  });
  assert.equal((body.match(/checked/g) || []).length, 1, body);
});

test("a bad guess option throws before anything changes", async () => {
  await assert.rejects(
    () => merge("<p>a</p>", "<p>a</p>", "<p>b</p>", { guess: { tabs: false } }),
    TypeError,
  );
  await assert.rejects(
    () => merge("<p>a</p>", "<p>a</p>", "<p>b</p>", { guess: { json: "no" } }),
    TypeError,
  );
});

const img = (alt) => `<img src="a.jpg" alt="${alt}">`;

test("two edits to different words of alt text both land", async () => {
  const { body, report } = await merge(
    img("Wooden rakes leaning against a salt ridge"),
    img("Old wooden rakes leaning against a salt ridge"),
    img("Wooden rakes leaning against a low salt ridge"),
  );
  assert.equal(body, img("Old wooden rakes leaning against a low salt ridge"));
  assert.equal(report.conflicts.length, 0);
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("two edits to the same word of alt text: one wins, the other word edit stays, one conflict", async () => {
  const { body, report } = await merge(
    img("A red barn in the snow"),
    img("An old red barn in the fog"),
    img("A red barn in the rain"),
  );
  assert.equal(body, img("An old red barn in the rain"));
  assert.equal(report.conflicts.length, 1);
  assert.equal(report.conflicts[0].kind, "attr");
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("two numbers in one alt text keep one value silently, the same from either tab", async () => {
  const a = await merge(
    img("Sales chart 2025"),
    img("Sales chart 2027"),
    img("Sales chart 2026"),
  );
  const b = await merge(
    img("Sales chart 2025"),
    img("Sales chart 2026"),
    img("Sales chart 2027"),
  );
  assert.match(a.body, /Sales chart 202[67]"/);
  assert.equal(a.body, b.body);
  assert.equal(a.report.conflicts.length, 0);
  assert.ok(
    a.report.decisions.some(
      (d) => d.kind === "attr" && d.detail === "single-value",
    ),
  );
  assert.equal(
    a.report.check.ok,
    true,
    JSON.stringify(a.report.check.failures),
  );
});

test("merge-literal=words keeps alt text whole", async () => {
  const wrap = (s) => `<figure merge-literal="words">${s}</figure>`;
  const { body, report } = await merge(
    wrap(img("Wooden rakes leaning against a salt ridge")),
    wrap(img("Old wooden rakes leaning against a salt ridge")),
    wrap(img("Wooden rakes leaning against a low salt ridge")),
  );
  assert.equal(
    body,
    wrap(img("Wooden rakes leaning against a low salt ridge")),
  );
  assert.equal(report.conflicts.length, 1);
});

const state = (o) => `<div data-state='${JSON.stringify(o)}'>x</div>`;
const stateOut = (o) =>
  `<div data-state="${JSON.stringify(o).replaceAll('"', "&quot;")}">x</div>`;

test("two edits to different keys of JSON in a data attribute both land", async () => {
  const { body, report } = await merge(
    state({ step: 1, budget: 1000 }),
    state({ step: 1, budget: 2000 }),
    state({ step: 2, budget: 1000 }),
  );
  assert.equal(body, stateOut({ step: 2, budget: 2000 }));
  assert.equal(report.conflicts.length, 0);
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("two edits to one JSON key: the policy side wins, the other key still lands", async () => {
  const b = state({ step: 1, budget: 1000 }),
    l = state({ step: 3, budget: 2000 }),
    r = state({ step: 2, budget: 1000 });
  const a = await merge(b, l, r);
  assert.equal(a.body, stateOut({ step: 2, budget: 2000 }));
  assert.equal(a.report.conflicts.length, 1);
  const c = await merge(b, l, r, { conflicts: "local" });
  assert.equal(c.body, stateOut({ step: 3, budget: 2000 }));
});

test("attributeMerge returning whole keeps the value whole", async () => {
  const { body, report } = await merge(
    state({ step: 1, budget: 1000 }),
    state({ step: 1, budget: 2000 }),
    state({ step: 2, budget: 1000 }),
    { attributeMerge: () => "whole" },
  );
  assert.equal(body, stateOut({ step: 2, budget: 1000 }));
  assert.equal(report.conflicts.length, 1);
});

const P = (vis, extra = "") =>
  "<div>" +
  [1, 2, 3]
    .map((n) => `<section${n === vis ? "" : " hidden"}>Panel ${n}</section>`)
    .join("") +
  extra +
  "</div>";

test("a panel only one tab added keeps its own state", async () => {
  const { body, report } = await merge(
    P(1),
    P(2, "<section hidden>Panel 4</section>"),
    P(3),
  );
  assert.match(body, /<section hidden="">Panel 4<\/section>/);
  assert.equal((body.match(/<section>/g) || []).length, 1, body);
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("a sibling's own edit to the settled attribute survives", async () => {
  const card = (s) =>
    "<div>" +
    s.map((x, i) => `<div data-status="${x}">${i + 1}</div>`).join("") +
    "</div>";
  const { body } = await merge(
    card(["current", "normal", "normal", "normal"]),
    card(["normal", "current", "normal", "archived"]),
    card(["normal", "normal", "current", "normal"]),
  );
  assert.equal(body, card(["normal", "normal", "current", "archived"]));
});

test("two new messages each marked new keep their marks", async () => {
  const feed = (items) =>
    "<ul>" +
    items.map(([t, n]) => `<li${n ? ' class="new"' : ""}>${t}</li>`).join("") +
    "</ul>";
  const { body, report } = await merge(
    feed([["Hi all"], ["Lunch?", 1]]),
    feed([["Hi all"], ["Lunch?"], ["Yes, noon", 1]]),
    feed([["Hi all"], ["Lunch?"], ["Pizza place", 1]]),
  );
  assert.equal((body.match(/class="new"/g) || []).length, 2, body);
  assert.equal(picks(report).length, 0);
});

test("a deleted done item does not make the other tab's tick a move", async () => {
  const base =
    '<ul><li data-id="1" class="done">Buy milk</li><li data-id="2">Walk dog</li><li data-id="3">Pay rent</li></ul>';
  const local =
    '<ul><li data-id="1">Buy milk</li><li data-id="2" class="done">Walk dog</li><li data-id="3">Pay rent</li></ul>';
  const remote =
    '<ul><li data-id="2">Walk dog</li><li data-id="3" class="done">Pay rent</li></ul>';
  const { body } = await merge(base, local, remote);
  assert.match(body, /data-id="2" class="done"/);
  assert.match(body, /data-id="3" class="done"/);
});

test("independent toggles and counters are not one of many", async () => {
  const det = (i) =>
    "<div>" +
    [1, 2, 3]
      .map(
        (n) =>
          `<details${n === i ? " open" : ""}><summary>${n}</summary>x</details>`,
      )
      .join("") +
    "</div>";
  const a = await merge(det(1), det(2), det(3));
  assert.equal((a.body.match(/open/g) || []).length, 2, a.body);
  const votes = (v) =>
    "<ul>" +
    v.map((x, i) => `<li data-votes="${x}">${i}</li>`).join("") +
    "</ul>";
  const b = await merge(votes([1, 0, 0]), votes([0, 1, 0]), votes([0, 0, 1]));
  assert.equal(b.body, votes([0, 1, 1]));
  const tb = (p) =>
    '<div role="toolbar">' +
    p.map((x, i) => `<button aria-pressed="${x}">${i}</button>`).join("") +
    "</div>";
  const c = await merge(
    tb([true, false, false]),
    tb([false, true, false]),
    tb([false, false, true]),
  );
  assert.equal(c.body, tb([false, true, true]));
});

test("radios inside a form and radios naming it with form= are one group", async () => {
  const f = (v) =>
    `<form id="f"><input type="radio" name="t" value="a"${v === "a" ? " checked" : ""}><input type="radio" name="t" value="b"${v === "b" ? " checked" : ""}></form><input form="f" type="radio" name="t" value="c"${v === "c" ? " checked" : ""}>`;
  const { body, report } = await merge(f("a"), f("c"), f("b"));
  assert.equal((body.match(/checked/g) || []).length, 1, body);
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("a framework attribute name settles without throwing", async () => {
  const bs = (i) =>
    "<div>" +
    [0, 1, 2]
      .map((j) => `<button @click="${j === i ? "a" : "b"}">${j}</button>`)
      .join("") +
    "</div>";
  const { body } = await merge(bs(0), bs(1), bs(2));
  assert.equal((body.match(/@click="a"/g) || []).length, 1, body);
});

test("a declared json attribute holding other text merges whole and does not throw", async () => {
  const opts = {
    attributeMerge: (el, n) => (n === "data-config" ? "json" : null),
  };
  const d = (c, p) => `<div data-config="${c}">x</div><p>${p}</p>`;
  const { report } = await merge(
    d("pending", "one"),
    d("pending", "two"),
    d("pending", "one three"),
    opts,
  );
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("JSON with a number past exact doubles merges whole", async () => {
  const s = (a, b) =>
    `<div data-s='{"id":12345678901234567890,"a":${a},"b":${b}}'>x</div>`;
  const { body, report } = await merge(s(1, 1), s(2, 1), s(1, 2));
  assert.match(body, /12345678901234567890/);
  assert.equal(report.conflicts.length, 1);
});

test("emptying a JSON attribute from both sides is no check failure", async () => {
  const { body, report } = await merge(
    state({ a: 1, b: 2 }),
    state({ b: 2 }),
    state({ a: 1 }),
  );
  assert.equal(body, stateOut({}));
  assert.equal(report.check.ok, true, JSON.stringify(report.check.failures));
});

test("a children-only morph settles a radio group", async () => {
  const { morphElement } = await import("../../src/index.js");
  const live = parse(doc("<fieldset>" + radio("dark") + "</fieldset>"));
  const fs = live.body.firstElementChild;
  await morphElement(fs, radio("system"), {
    base: radio("light"),
    children: true,
  });
  assert.equal((fs.innerHTML.match(/checked/g) || []).length, 1, fs.innerHTML);
});
