import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

// The report names the scripts a merge ran (executed) and which live element each
// replaced (swapped), so a caller can tell a changed script from a removed one.
const page = (head, body) => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

async function setup(html) {
  const dom = new JSDOM(html, { runScripts: "dangerously", url: "https://x.test/a.html" });
  const { window } = dom;
  for (const k of ["window", "document", "Node", "NodeFilter", "DOMParser", "Element", "HTMLElement", "Text", "Comment", "DocumentFragment", "MutationObserver"]) globalThis[k] = k === "window" ? window : window[k];
  const { mergeDocument } = await import("../../src/index.js");
  return { window, doc: window.document, merge: (remote) => mergeDocument({ live: window.document, remote }) };
}

test("a changed body script is reported as executed and as replacing its live element", async () => {
  const { window, doc, merge } = await setup(page("", '<p>x</p><script>window.runs = (window.runs || []).concat("a1")</script>'));
  const before = doc.querySelector("script");
  const report = await merge(page("", '<p>x</p><script>window.runs = (window.runs || []).concat("a2")</script>'));
  assert.deepEqual([...window.runs], ["a1", "a2"]);
  assert.equal(report.scripts.executed.length, 1);
  assert.equal(report.scripts.swapped.get(before), report.scripts.executed[0]);
  assert.equal(before.isConnected, false);
  assert.equal(report.scripts.executed[0].isConnected, true);
});

test("a changed head script runs again and is reported", async () => {
  const { window, doc, merge } = await setup(page('<script>window.head = (window.head || []).concat("h1")</script>', "<p>x</p>"));
  const before = doc.querySelector("head script");
  const report = await merge(page('<script>window.head = (window.head || []).concat("h2")</script>', "<p>x</p>"));
  assert.deepEqual([...window.head], ["h1", "h2"]);
  assert.equal(report.scripts.executed.length, 1);
  assert.equal(report.scripts.swapped.get(before), report.scripts.executed[0]);
});

test("a markup-only change reports no scripts", async () => {
  const { merge } = await setup(page("", "<p>x</p><script>window.n = 1</script>"));
  const report = await merge(page("", "<p>y</p><script>window.n = 1</script>"));
  assert.equal(report.scripts.executed.length, 0);
  assert.equal(report.scripts.swapped.size, 0);
});

test("a removed script is not in swapped", async () => {
  const { doc, merge } = await setup(page("", "<p>x</p><script>window.n = 1</script>"));
  const before = doc.querySelector("script");
  const report = await merge(page("", "<p>x</p>"));
  assert.equal(before.isConnected, false);
  assert.equal(report.scripts.swapped.has(before), false);
});
