// Attribute names the HTML parser accepts but setAttribute refuses, such as
// Alpine's @click, must survive every merge path. Fails when a copy site goes
// back to setAttribute alone: the merge then throws InvalidCharacterError.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, doc } from "./lib/dom.js";
import { mergeDocument } from "../../src/index.js";

const run = async (base, local, remote) => {
  const live = parse(doc(local));
  await mergeDocument({ live, base: doc(base), remote: doc(remote) });
  return live.body.innerHTML;
};

test("attribute names: a remote insert carrying @click is copied", async () => {
  const b = "<ul><li>One</li></ul>";
  const r =
    '<ul><li>One</li><li><button @click="open = !open">Two</button></li></ul>';
  assert.equal(await run(b, b, r), r);
});

test("attribute names: a @click value edited on one side merges", async () => {
  const b = '<div><button @click="a()">Go</button></div>';
  const r = '<div><button @click="b()">Go</button></div>';
  assert.equal(
    await run(b, '<div><button @click="a()">Go now</button></div>', r),
    '<div><button @click="b()">Go now</button></div>',
  );
});

test("attribute names: a @click element inside inline text is copied", async () => {
  const b = "<p>Hello world</p>";
  const r = '<p>Hello <a href="#" @click.prevent="go()">there</a> world</p>';
  assert.equal(await run(b, b, r), r);
});

test("attribute names: a remote script carrying @load is inserted", async () => {
  const b = "<div></div>";
  const r = '<div><script @load="init()">1</script></div>';
  assert.equal(await run(b, b, r), r);
});
