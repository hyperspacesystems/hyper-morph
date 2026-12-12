// Boolean attributes merge by presence (checked and checked="checked" are
// one state), and a change of presence is still reported as a decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, doc } from "./lib/dom.js";
import { mergeDocument } from "../../src/index.js";

const run = async (base, local, remote) => {
  const live = parse(doc(local));
  const report = await mergeDocument({
    live,
    base: doc(base),
    remote: doc(remote),
  });
  return { html: live.body.innerHTML, report };
};
const attrDecisions = (report, name) =>
  report.decisions.filter((d) => d.kind === "attr" && d.name === name);

test("boolean attributes: a remote tick is reported as a remote decision", async () => {
  const b = '<p><input type="checkbox"><span>x</span></p>';
  const r = '<p><input type="checkbox" checked=""><span>x</span></p>';
  const { html, report } = await run(
    b,
    '<p><input type="checkbox"><span>y</span></p>',
    r,
  );
  assert.equal(html, '<p><input type="checkbox" checked=""><span>y</span></p>');
  assert.deepEqual(
    attrDecisions(report, "checked").map((d) => d.source),
    ["remote"],
  );
});

test("boolean attributes: a respelling alone is no decision and no change", async () => {
  const b = '<p><input type="checkbox" checked=""><span>x</span></p>';
  const r = '<p><input type="checkbox" checked="checked"><span>x</span></p>';
  const { html, report } = await run(
    b,
    '<p><input type="checkbox"><span>x</span></p>',
    r,
  );
  assert.equal(html, '<p><input type="checkbox"><span>x</span></p>');
  assert.equal(report.conflicts.length, 0);
});
