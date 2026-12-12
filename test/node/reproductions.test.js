// The hand-written reproductions from the live sync study (R1 to R14) and
// the ones found while planning the fix (R15 to R21). Each case names its
// expected page in test/corpus/reproductions.json. A case listed in
// test/corpus/known-failures.json is a known failure: it must still fail, and
// the test fails the moment it starts to pass, so the fix is recorded by
// removing its name from that list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { problems, merge } from "../corpus/lib/reproduce.mjs";

const read = (name) =>
  JSON.parse(
    readFileSync(new URL("../corpus/" + name, import.meta.url), "utf8"),
  );
const cases = read("reproductions.json");
// Each known failure maps to the exact list of problems it shows today, so a
// listed case that fails in a new way also fails the test.
const known = read("known-failures.json").reproductions;

test("reproductions: every known failure names a case, and every case has an expected result", () => {
  const names = new Set(cases.map((c) => c.name));
  assert.equal(names.size, cases.length, "two cases share a name");
  for (const name of Object.keys(known))
    assert.ok(names.has(name), "no such case: " + name);
  for (const c of cases) {
    const keys = Object.keys(c.expect || {})
      .sort()
      .join(",");
    const ok = c.round2
      ? keys === "converged,x2conflicts"
      : keys === "body,conflicts" || keys === "body,conflicts,diverged";
    assert.ok(
      ok,
      "expect block must name exactly the checked fields: " +
        c.name +
        " has " +
        keys,
    );
  }
});

for (const c of cases)
  test("reproduction: " + c.name, async () => {
    const found = await problems(c);
    if (c.name in known) {
      assert.ok(
        found.length > 0,
        "this known failure now passes: remove it from test/corpus/known-failures.json",
      );
      assert.deepEqual(
        found,
        known[c.name],
        "this known failure fails differently than test/corpus/known-failures.json records",
      );
    } else assert.deepEqual(found, []);
  });

// A clean tab is merged the way ClayJS merges it: the tab's own capture is
// both base and local, so the fast path is attempted. Fails if the helper goes
// back to passing the base as a separate string, which never reaches the
// fast path.
test("reproductions: a clean tab with fastPath on attempts the fast path", async () => {
  const b = "<ol><li>Alpha</li><li>Bravo</li></ol>";
  const m = await merge(b, b, "<ol><li>Bravo</li><li>Alpha</li></ol>", {
    fastPath: true,
  });
  assert.equal(m.fastPathAttempted, 1);
  assert.equal(m.body, "<ol><li>Bravo</li><li>Alpha</li></ol>");
});
