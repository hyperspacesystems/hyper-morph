// Regressions from the Milestone 7 attack rounds that the reproductions do
// not pin by themselves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, doc, document } from "./lib/dom.js";
import { mergeDocument, morphElement } from "../../src/index.js";
import { observe } from "../corpus/lib/reproduce.mjs";

const merge = async (base, local, remote) => {
  const live = parse(doc(local));
  const report = await mergeDocument({
    live,
    base: parse(doc(base)),
    remote: parse(doc(remote)),
  });
  return { body: live.body.innerHTML, report };
};
const bar = (style) => `<span style="${style}"></span>`;

test("a style clash over one property keeps the other change and is a conflict", async () => {
  const { body, report } = await merge(
    bar("width: 10%; color: red"),
    bar("width: 20%; color: blue"),
    bar("width: 30%; color: red"),
  );
  assert.match(body, /width: 30%/);
  assert.match(body, /color: blue/);
  assert.deepEqual(
    report.conflicts.map((c) => c.kind + ":" + c.name),
    ["attr:style"],
  );
});

test("a style clash with nothing else changed is a conflict", async () => {
  const { body, report } = await merge(
    bar("width: 10%"),
    bar("width: 20%"),
    bar("width: 30%"),
  );
  assert.equal(body, bar("width: 30%"));
  assert.equal(report.conflicts.length, 1);
  const tight = await merge(
    bar("color:red"),
    bar("color:blue"),
    bar("color:green"),
  );
  assert.equal(tight.body, bar("color:green"));
});

test("two people typing into the same empty item: the caret stays in the local text", async () => {
  for (const [mine, theirs, want, at] of [
    ["milk and", "eggs", "eggs milk and", 13],
    ["abc", "xyz", "abc xyz", 3],
  ]) {
    const ed = document.createElement("ul");
    ed.setAttribute("contenteditable", "true");
    ed.innerHTML = `<li>a</li><li>${mine}</li>`;
    document.body.append(ed);
    const text = ed.querySelectorAll("li")[1].firstChild;
    ed.focus();
    const sel = document.getSelection();
    const r = document.createRange();
    r.setStart(text, mine.length);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    await morphElement(
      ed,
      `<ul contenteditable="true"><li>a</li><li>${theirs}</li></ul>`,
      { base: `<ul contenteditable="true"><li>a</li><li></li></ul>` },
    );
    const item = ed.querySelectorAll("li")[1];
    assert.equal(item.textContent, want);
    const s = document.getSelection();
    assert.equal(s.anchorNode, item.firstChild);
    assert.equal(s.anchorOffset, at);
    ed.remove();
  }
});

test("two different elements with no text land in the same order from either side", async () => {
  for (const [x, y] of [
    ['<img src="cat.png">', '<img src="dog.png">'],
    ['<li class="x"></li>', '<li class="y"></li>'],
  ]) {
    const wrap = (s) => `<ul><li>a</li>${s}</ul>`;
    const a = await merge(wrap(""), wrap(x), wrap(y));
    const b = await merge(wrap(""), wrap(y), wrap(x));
    assert.equal(a.body, b.body);
  }
});

test("two photos added at one spot: a crossed second exchange keeps two, alike in both tabs", async () => {
  const o = await observe({
    round2: true,
    base: "<div><p>a</p></div>",
    a: '<div><p>a</p><img src="cat.png"></div>',
    c: '<div><p>a</p><img src="dog.png"></div>',
  });
  assert.equal(o.x1, o.x2);
  assert.equal((o.x1.match(/<img/g) || []).length, 2, o.x1);
});

test("look-alike rows keep their own labels when both sides move a state class", async () => {
  const tabs = (on) =>
    "<nav>" +
    [1, 2, 3, 4]
      .map(
        (i) =>
          `<button class="tab${i === on ? " active" : ""}">Week ${i}</button>`,
      )
      .join("") +
    "</nav>";
  const { body } = await merge(tabs(1), tabs(2), tabs(3));
  for (const i of [1, 2, 3, 4])
    assert.equal(body.split(`Week ${i}<`).length, 2, body);
  const rows = (on, edit = "") =>
    "<ul>" +
    ["alpha row", "bravo row", "charlie row"]
      .map(
        (t, i) =>
          `<li${i === on ? ' class="a"' : ""}>${t}${i === 0 ? edit : ""}</li>`,
      )
      .join("") +
    "</ul>";
  const e = await merge(rows(0), rows(1), rows(0, " R"));
  assert.match(e.body, /<li>alpha row R<\/li><li class="a">bravo row<\/li>/);
});

test("two values typed into one empty attribute both stay, with a space", async () => {
  const img = (alt) => `<img alt="${alt}">`;
  const a = await merge(img(""), img("Room 12"), img("Room 15"));
  const b = await merge(img(""), img("Room 15"), img("Room 12"));
  assert.equal(a.body, img("Room 12 Room 15"));
  assert.equal(b.body, a.body);
});

test("two different picks in one group end the same in every tab, even on a crossed exchange", async () => {
  const tabs = (on) =>
    "<nav>" +
    ["A", "B", "C"]
      .map(
        (t) => `<button class="tab${t === on ? " active" : ""}">${t}</button>`,
      )
      .join("") +
    "</nav>";
  const a = await merge(tabs("A"), tabs("B"), tabs("C"));
  const b = await merge(tabs("A"), tabs("C"), tabs("B"));
  assert.equal(a.body, b.body);
  assert.equal((a.body.match(/active/g) || []).length, 1);
  const o = await observe({
    round2: true,
    base: tabs("A"),
    a: tabs("B"),
    c: tabs("C"),
  });
  assert.equal(o.m1, o.m2);
  assert.equal(o.x1, o.x2);
});
