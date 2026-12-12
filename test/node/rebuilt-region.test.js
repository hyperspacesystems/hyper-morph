import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, doc } from "./lib/dom.js";
import { mergeDocument } from "../../src/index.js";

const LIST =
  "<section><ul><li>Flour 12 kg</li><li>Tea 4 box</li></ul></section>";
const TABLE =
  "<section><table><tbody><tr><td>Flour</td><td>12 kg</td></tr><tr><td>Tea</td><td>4 box</td></tr></tbody></table></section>";

const merge = async (base, local, remote) => {
  const live = parse(doc(local));
  const report = await mergeDocument({
    live,
    base: parse(doc(base)),
    remote: parse(doc(remote)),
  });
  return { html: live.body.innerHTML, report };
};

test("words added inside one cell's text land in the table", async () => {
  for (const [local, remote] of [
    [LIST.replace("Tea 4 box", "Tea 4 box green"), TABLE],
    [TABLE, LIST.replace("Tea 4 box", "Tea 4 box green")],
  ]) {
    const { html, report } = await merge(LIST, local, remote);
    assert.equal(html, TABLE.replace("4 box", "4 box green"));
    assert.deepEqual(report.conflicts, []);
    assert.equal(report.check.ok, true);
  }
});

test("an edit that spans two cells stays beside the table", async () => {
  const local = LIST.replace("Flour 12 kg", "Rye 20 kg");
  const { html, report } = await merge(LIST, local, TABLE);
  assert.equal(
    html,
    TABLE.replace("</table>", "</table><ul><li>Rye 20 kg</li></ul>"),
  );
  assert.deepEqual(report.conflicts, []);
  const kept = report.decisions.filter(
    (d) => d.detail === "kept-beside-rebuild",
  );
  assert.equal(kept.length, 1);
  assert.equal(report.check.ok, true);
});

test("a rebuild sharing under half the words keeps both versions", async () => {
  const local = LIST.replace("Tea 4 box", "Tea 5 box");
  const remote =
    "<section><table><tbody><tr><td>Milk</td><td>2 l</td></tr></tbody></table></section>";
  const { html, report } = await merge(LIST, local, remote);
  assert.match(html, /Tea 5 box/);
  assert.match(html, /Milk/);
  assert.deepEqual(
    report.conflicts.map((c) => c.detail),
    ["edit-beats-delete"],
  );
});

const both = async (base, edit, rebuilt) => [
  await merge(base, edit, rebuilt),
  await merge(base, rebuilt, edit),
];

test("an edit that spans two cells stays beside the table on both tabs", async () => {
  const local = LIST.replace("Flour 12 kg", "Rye 20 kg");
  for (const { html } of await both(LIST, local, TABLE))
    assert.equal(
      html,
      TABLE.replace("</table>", "</table><ul><li>Rye 20 kg</li></ul>"),
    );
});

test("checkboxes the rebuild moved into cells are never lost", async () => {
  const base =
    '<section><ul><li><input type="checkbox" name="a"> Flour 12 kg</li><li><input type="checkbox" name="b"> Tea 4 box</li></ul></section>';
  const rebuilt =
    '<section><table><tbody><tr><td><input type="checkbox" name="a"></td><td>Flour 12 kg</td></tr><tr><td><input type="checkbox" name="b"></td><td>Tea 4 box</td></tr></tbody></table></section>';
  for (const { html } of await both(
    base,
    base.replace("Tea 4 box", "Tea 5 box"),
    rebuilt,
  )) {
    assert.match(html, /name="a"/);
    assert.match(html, /name="b"/);
    assert.match(html, /Tea 5 box/);
  }
});

test("paragraphs the rebuild moved into a list are never lost", async () => {
  const base =
    '<div class="list"><div class="item"><p>Alpha one</p></div><div class="item"><p>Bravo two</p></div></div>';
  const rebuilt =
    "<section><ul><li><p>Alpha one</p></li><li><p>Bravo two</p></li></ul></section>";
  const edit = base
    .replace("Alpha one", "Alpha one edited")
    .replace(
      "</div></div>",
      '</div><div class="item"><p>Charlie three</p></div></div>',
    );
  for (const { html } of await both(base, edit, rebuilt))
    for (const w of ["Alpha one edited", "Bravo two", "Charlie three"])
      assert.ok(html.includes(w), w);
});

test("a rebuild that also reorders rows never writes an edit into another row", async () => {
  const base =
    "<section><ul><li>Tea 4 box</li><li>Coffee 4 box</li></ul></section>";
  const rebuilt =
    "<section><table><tbody><tr><td>Coffee</td><td>4 box</td></tr><tr><td>Tea</td><td>4 box</td></tr></tbody></table></section>";
  for (const { html } of await both(
    base,
    base.replace("Tea 4 box", "Tea 5 box"),
    rebuilt,
  )) {
    assert.match(html, /<td>Coffee<\/td><td>4 box<\/td>/);
    assert.match(html, /Tea 5 box/);
  }
});

test("an edit both tabs made alike lands once", async () => {
  for (const [edit, cell] of [
    ["Tea 4 box green", "4 box green"],
    ["Tea 5 box", "5 box"],
  ]) {
    const rebuilt = TABLE.replace(">4 box<", ">" + cell + "<");
    for (const { html } of await both(
      LIST,
      LIST.replace("Tea 4 box", edit),
      rebuilt,
    ))
      assert.equal(html, rebuilt);
  }
});

test("a kept paragraph keeps its bold words", async () => {
  const base =
    "<section><p>Keep <b>very important</b> Flour 12 kg and Tea 4 box.</p></section>";
  const { html } = await merge(
    base,
    base.replace("Flour 12 kg", "Rye 20 kg"),
    "<section><table><tbody><tr><td>Keep Flour</td><td>12 kg</td></tr><tr><td>and Tea</td><td>4 box.</td></tr></tbody></table></section>",
  );
  assert.match(
    html,
    /<p>Keep <b>very important<\/b> Rye 20 kg and Tea 4 box\.<\/p>/,
  );
});

test("an edited style inside a rebuilt region merges without throwing", async () => {
  const base =
    "<section><div><style>.a{color:red}</style><p>Flour 12 kg</p><p>Tea 4 box</p></div></section>";
  for (const { html } of await both(base, base.replace("red", "blue"), TABLE))
    assert.match(html, /color:blue/);
});

test("a deleted word leaves no stray space in the cell", async () => {
  const base =
    "<section><ul><li>Organic whole Flour 12 kg</li><li>Tea 4 box</li></ul></section>";
  const rebuilt =
    "<section><table><tbody><tr><td>Organic whole Flour</td><td>12 kg</td></tr><tr><td>Tea</td><td>4 box</td></tr></tbody></table></section>";
  const { html } = await merge(
    base,
    base.replace("Organic whole ", ""),
    rebuilt,
  );
  assert.match(html, /<td>Flour<\/td>/);
});

test("a kept list on an indented page has no blank lines", async () => {
  const base =
    "<section>\n  <ul>\n    <li>Flour 12 kg</li>\n    <li>Tea 4 box</li>\n  </ul>\n</section>";
  const { html } = await merge(
    base,
    base.replace("</li>\n  </ul>", "</li>\n    <li>Salt 9 kg</li>\n  </ul>"),
    "<section>\n  <table>\n    <tbody>\n      <tr><td>Flour</td><td>12 kg</td></tr>\n      <tr><td>Tea</td><td>4 box</td></tr>\n    </tbody>\n  </table>\n</section>",
  );
  assert.match(html, /<ul>\n    <li>Salt 9 kg<\/li>\n  <\/ul>/);
});

test("a block dragged into a column the other tab removed survives", async () => {
  const block = (id, t) =>
    '<div class="block" id="' +
    id +
    '"><div class="content">' +
    t +
    "</div></div>";
  const A = block("a1", "Collect whites"),
    M = block("a2", "Read the allergen matrix"),
    C = block("a3", "Book the course"),
    D = block("b1", "Arrive early"),
    E = block("b2", "Sign in");
  const cols = (x, y) =>
    '<div class="page"><div class="cols" id="cols"><div class="col" id="ca">' +
    x +
    '</div><div class="col" id="cb">' +
    y +
    "</div></div></div>";
  const base = cols(A + M + C, D + E);
  const flat = '<div class="page">' + A + M + C + D + E + "</div>";
  const dragged = cols(A + C, D + E + M);
  for (const { html } of await both(base, dragged, flat))
    assert.equal(html.match(/allergen/g)?.length, 1);
});
