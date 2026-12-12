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
  return { live, report };
};

test("bullets to numbers on remote keeps the live items and local's edit", async () => {
  const base = "<ul><li>Alpha one</li><li>Bravo two</li></ul>";
  const local = "<ul><li>Alpha one</li><li>Bravo two edited</li></ul>";
  const remote = "<ol><li>Alpha one</li><li>Bravo two</li></ol>";
  const live = parse(doc(local));
  const items = [...live.querySelectorAll("li")];
  const report = await mergeDocument({
    live,
    base: parse(doc(base)),
    remote: parse(doc(remote)),
  });
  assert.equal(
    live.body.innerHTML,
    "<ol><li>Alpha one</li><li>Bravo two edited</li></ol>",
  );
  assert.deepEqual([...live.querySelectorAll("li")], items);
  assert.deepEqual(report.conflicts, []);
});

test("a heading level change keeps the other side's words", async () => {
  const { live, report } = await merge(
    "<h2>Opening hours</h2><p>x</p>",
    "<h2>Opening hours today</h2><p>x</p>",
    "<h3>Opening hours</h3><p>x</p>",
  );
  assert.equal(live.body.innerHTML, "<h3>Opening hours today</h3><p>x</p>");
  assert.deepEqual(report.conflicts, []);
});

test("bold to italic stays a formatting change, not a retag pair", async () => {
  const { live } = await merge(
    "<p>a <b>bold</b> word</p>",
    "<p>a <b>very bold</b> word</p>",
    "<p>a <i>bold</i> word</p>",
  );
  assert.match(live.body.innerHTML, /<i>/);
  assert.match(live.body.innerHTML, /very/);
});

test("an input and a textarea in one slot both stay", async () => {
  const { live, report } = await merge(
    '<form><input name="m" value="hi"></form>',
    '<form><input name="m" value="hi there"></form>',
    '<form><textarea name="m">hi</textarea></form>',
  );
  assert.equal(live.querySelector("input")?.getAttribute("value"), "hi there");
  assert.equal(live.querySelectorAll("textarea").length, 1);
  assert.deepEqual(
    report.conflicts.map((c) => c.detail),
    ["edit-beats-delete"],
  );
});

test("two unrelated lists in one slot do not pair", async () => {
  const { live, report } = await merge(
    "<div><ul><li>milk</li><li>eggs</li></ul></div>",
    "<div><ul><li>milk</li><li>eggs</li><li>bread</li></ul></div>",
    "<div><ol><li>Book the venue</li><li>Send invites</li></ol></div>",
  );
  assert.equal(live.querySelectorAll("ul").length, 1);
  assert.equal(live.querySelectorAll("ol").length, 1);
  for (const w of ["milk", "eggs", "bread", "Book the venue", "Send invites"])
    assert.ok(live.body.textContent.includes(w), w);
  assert.deepEqual(
    report.conflicts.map((c) => c.detail),
    ["edit-beats-delete"],
  );
});
