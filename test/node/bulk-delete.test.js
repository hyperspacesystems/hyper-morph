import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, doc } from "./lib/dom.js";
import { mergeDocument } from "../../src/index.js";

const merge = async (base, local, remote) => {
  const live = parse(doc(local));
  const report = await mergeDocument({
    live,
    base: parse(doc(base)),
    remote: parse(doc(remote)),
  });
  return { html: live.body.innerHTML, report };
};

const list = (items) =>
  "<ul>" + items.map((i) => "<li>" + i + "</li>").join("") + "</ul>";

test("a row deleted on one tab stays deleted when the other tab marked every row alike", async () => {
  const base = list(["Flour", "Tea", "Salt"]);
  const deleted = list(["Flour", "Salt"]);
  const marked =
    '<ul><li class="ok">Flour</li><li class="ok">Tea</li><li class="ok">Salt</li></ul>';
  for (const [local, remote] of [
    [deleted, marked],
    [marked, deleted],
  ]) {
    const { html, report } = await merge(base, local, remote);
    assert.equal(
      html,
      '<ul><li class="ok">Flour</li><li class="ok">Salt</li></ul>',
    );
    assert.deepEqual(report.conflicts, []);
    assert.equal(report.check.ok, true);
    assert.equal(
      report.decisions.filter((d) => d.detail === "delete-beats-bulk-change")
        .length,
      1,
    );
  }
});

test("a row the other tab typed in comes back", async () => {
  const base = list(["Flour", "Tea", "Salt"]);
  const { html, report } = await merge(
    base,
    list(["Flour", "Salt"]),
    list(["Flour", "Tea and honey", "Salt"]),
  );
  assert.equal(html, list(["Flour", "Tea and honey", "Salt"]));
  assert.deepEqual(
    report.conflicts.map((c) => c.detail),
    ["edit-beats-delete"],
  );
});

test("a change to some rows only is an edit of that row", async () => {
  const base = list(["Flour", "Tea", "Salt"]);
  const { html } = await merge(
    base,
    list(["Flour", "Salt"]),
    '<ul><li>Flour</li><li class="ok">Tea</li><li>Salt</li></ul>',
  );
  assert.equal(
    html,
    '<ul><li>Flour</li><li class="ok">Tea</li><li>Salt</li></ul>',
  );
});

const both = async (base, deleted, changed) => [
  await merge(base, deleted, changed),
  await merge(base, changed, deleted),
];

test("a row the other tab marked like every row and typed in comes back", async () => {
  const base = list(["Flour", "Tea", "Salt"]);
  for (const changed of [
    '<ul><li class="ok">Flour</li><li class="ok">Tea and honey</li><li class="ok">Salt</li></ul>',
    '<ul><li class="ok"><b>Flour</b> </li><li class="ok"><b>Tea</b> green</li><li class="ok"><b>Salt</b> </li></ul>',
  ]) {
    const b = changed.includes("<b>")
      ? "<ul><li><b>Flour</b> </li><li><b>Tea</b> </li><li><b>Salt</b> </li></ul>"
      : base;
    const deleted = b.replace(/<li>(<b>)?Tea(<\/b>)? <\/li>|<li>Tea<\/li>/, "");
    for (const { html } of await both(b, deleted, changed))
      assert.match(html, /honey|green/);
  }
});

test("a code block whose indentation the other tab fixed comes back", async () => {
  const base =
    "<div><pre>def a():\n  pass</pre><pre>def b():\n  pass</pre><pre>def c():\n  pass</pre></div>";
  const deleted =
    "<div><pre>def a():\n  pass</pre><pre>def c():\n  pass</pre></div>";
  const changed =
    '<div><pre class="py">def a():\n  pass</pre><pre class="py">def b():\n    pass</pre><pre class="py">def c():\n  pass</pre></div>';
  for (const { html } of await both(base, deleted, changed))
    assert.match(html, /def b\(\):\n {4}pass/);
});

test("a note moved into the deleted row brings the row back", async () => {
  const base =
    '<div id="inbox"><p>Secret note</p></div><ul><li>Flour</li><li>Tea</li><li>Salt</li></ul>';
  const deleted =
    '<div id="inbox"><p>Secret note</p></div><ul><li>Flour</li><li>Salt</li></ul>';
  const changed =
    '<div id="inbox"></div><ul><li class="ok">Flour</li><li class="ok">Tea<p>Secret note UPDATED</p></li><li class="ok">Salt</li></ul>';
  for (const { html } of await both(base, deleted, changed))
    assert.match(html, /<li class="ok">Tea<p>Secret note UPDATED<\/p><\/li>/);
});

test("marking every row done counts as one change on rows with different classes", async () => {
  const base =
    '<ul><li class="item">Flour</li><li class="item featured">Tea</li><li class="item">Salt</li></ul>';
  const deleted =
    '<ul><li class="item">Flour</li><li class="item">Salt</li></ul>';
  const changed =
    '<ul><li class="item done">Flour</li><li class="item featured done">Tea</li><li class="item done">Salt</li></ul>';
  for (const { html, report } of await both(base, deleted, changed)) {
    assert.equal(
      html,
      '<ul><li class="item done">Flour</li><li class="item done">Salt</li></ul>',
    );
    assert.deepEqual(report.conflicts, []);
  }
});

test("a row moved to another list keeps the change made to every row", async () => {
  const li = (id, t, c = "") =>
    '<li id="' + id + '"' + (c ? ' class="' + c + '"' : "") + ">" + t + "</li>";
  const base =
    "<div><ul>" +
    li("f", "Flour") +
    li("t", "Tea") +
    li("s", "Salt") +
    "</ul><ol>" +
    li("r", "Rice") +
    "</ol></div>";
  const moved =
    "<div><ul>" +
    li("f", "Flour") +
    li("s", "Salt") +
    "</ul><ol>" +
    li("r", "Rice") +
    li("t", "Tea") +
    "</ol></div>";
  const marked =
    "<div><ul>" +
    li("f", "Flour", "ok") +
    li("t", "Tea", "ok") +
    li("s", "Salt", "ok") +
    "</ul><ol>" +
    li("r", "Rice") +
    "</ol></div>";
  for (const { html } of await both(base, moved, marked))
    assert.match(html, /<li id="t" class="ok">Tea<\/li><\/ol>/);
});
