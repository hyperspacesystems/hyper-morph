import test from "node:test";
import assert from "node:assert/strict";
import { parse, doc } from "./lib/dom.js";
import { mergeDocument } from "../../src/index.js";

async function both(base, local, remote) {
  const out = [];
  for (const [l, r] of [
    [local, remote],
    [remote, local],
  ]) {
    const live = parse(doc(l));
    const report = await mergeDocument({
      live,
      base: parse(doc(base)),
      remote: parse(doc(r)),
    });
    out.push({ html: live.body.innerHTML, report });
  }
  return out;
}

const row = (t, c = "") =>
  '<li><input type="checkbox"' + (c ? " checked" : "") + "> " + t + "</li>";

test("two identical rows: delete one, tick the other, one ticked row stays", async () => {
  const base = "<ul>" + row("Pads") + row("Pads") + row("Chain") + "</ul>";
  const del2 = "<ul>" + row("Pads") + row("Chain") + "</ul>";
  for (const ticked of [0, 1]) {
    const tick =
      "<ul>" +
      row("Pads", ticked === 0) +
      row("Pads", ticked === 1) +
      row("Chain") +
      "</ul>";
    for (const { html, report } of await both(base, del2, tick)) {
      assert.equal(html.match(/Pads/g).length, 1, html);
      assert.match(html, /checked/);
      assert.equal(report.conflicts.length, 0);
    }
  }
});

test("an insert before look-alike buttons keeps the other tab's change on its button", async () => {
  const b = (t) => '<button class="b">' + t + "</button>";
  const base = "<div>" + b(0) + b(0) + "</div>";
  const ins = "<div>" + b("x") + b(0) + b(0) + "</div>";
  const chg = "<div>" + b(0) + b(5) + "</div>";
  for (const { html } of await both(base, ins, chg))
    assert.equal(html, "<div>" + b("x") + b(0) + b(5) + "</div>");
});

test("an insert before two look-alike buttons keeps both labels", async () => {
  const b = (t) => '<button class="b">' + t + "</button>";
  const base =
    '<div class="t">' + b("Add") + b("Add") + "<span>Total: 3</span></div>";
  const ins =
    '<div class="t">' +
    b("New") +
    b("Add") +
    b("Add") +
    "<span>Total: 4</span></div>";
  const ren =
    '<div class="t">' + b("Add") + b("Added") + "<span>Total: 3</span></div>";
  for (const { html } of await both(base, ins, ren))
    assert.equal(
      html,
      '<div class="t">' +
        b("New") +
        b("Add") +
        b("Added") +
        "<span>Total: 4</span></div>",
    );
});

test("an edit to the second of two look-alike rows stays on the second", async () => {
  const base = "<ul><li>A</li><li>A</li><li>Y</li></ul>";
  const l = "<ul><li>Z</li><li>A</li><li>A</li><li>Y2</li></ul>";
  const r = "<ul><li>A</li><li>B</li><li>Y</li></ul>";
  for (const { html } of await both(base, l, r))
    assert.equal(html, "<ul><li>Z</li><li>A</li><li>B</li><li>Y2</li></ul>");
});

test("a section swapped with its subsection on one tab merges clean", async () => {
  const s = (h, p, inner = "") =>
    "<section><h2>" + h + "</h2><p>" + p + "</p>" + inner + "</section>";
  // Paragraphs past the 64-character hint, so the outer section's words do
  // not cover the inner one's and the swap reaches the move-cycle check.
  const Bikes =
    "Half of the bikes we see at drop-ins need under ten pounds of parts.";
  const Logs =
    "In 2025 we logged 412 repairs; most of them were brakes or punctures.";
  const base =
    "<article>" +
    s("Need", Bikes, s("Data", Logs)) +
    s("Plan", "Two") +
    "</article>";
  const swap =
    "<article>" +
    s("Data", Logs, s("Need", Bikes)) +
    s("Plan", "Two") +
    "</article>";
  const edit =
    "<article>" +
    s("Need", Bikes, s("Data", Logs)) +
    s("Plan", "Three") +
    "</article>";
  for (const { html, report } of await both(base, swap, edit)) {
    assert.equal(
      html,
      "<article>" +
        s("Data", Logs, s("Need", Bikes)) +
        s("Plan", "Three") +
        "</article>",
    );
    assert.equal(report.conflicts.length, 0);
  }
});

test("each tab moving one section into the other: the remote tab's nesting wins", async () => {
  const base =
    '<div><section id="a"><p>A</p></section><section id="b"><p>B</p></section></div>';
  const l =
    '<div><section id="b"><p>B</p><section id="a"><p>A</p></section></section></div>';
  const r =
    '<div><section id="a"><p>A</p><section id="b"><p>B</p></section></section></div>';
  const [one, two] = await both(base, l, r);
  assert.equal(one.html, r);
  assert.equal(two.html, l);
  for (const { report } of [one, two]) assert.ok(report.conflicts.length > 0);
});

test("a placeholder deleted under one heading stays deleted there, not under another", async () => {
  const base = "<div><h2>Intro</h2><p>TBD</p><h2>Budget</h2><p>TBD</p></div>";
  const del = "<div><h2>Intro</h2><h2>Budget</h2><p>TBD</p></div>";
  const fill =
    "<div><h2>Intro</h2><p>We propose three workshops.</p><h2>Budget</h2><p>TBD</p></div>";
  for (const { html } of await both(base, del, fill))
    assert.equal(html, fill.replace("<p>TBD</p></div>", "<p>TBD</p></div>"));
});

test("with three identical rows, the edited one keeps its place", async () => {
  const base = "<ul><li>Pads</li><li>Pads</li><li>Pads</li><li>Chain</li></ul>";
  const del = "<ul><li>Pads</li><li>Pads</li><li>Chain</li></ul>";
  const edit =
    "<ul><li>Pads</li><li>Pads</li><li>Pads (ordered)</li><li>Chain</li></ul>";
  for (const { html, report } of await both(base, del, edit)) {
    assert.equal(
      html,
      "<ul><li>Pads</li><li>Pads (ordered)</li><li>Chain</li></ul>",
    );
    assert.equal(report.conflicts.length, 0);
  }
});

test("two templates with different content are not twins", async () => {
  const base =
    '<div><template><p id="a">First</p></template><template><p id="b">Second</p></template></div>';
  const del = '<div><template><p id="b">Second</p></template></div>';
  const edit =
    '<div><template><p id="a">First edited</p></template><template><p id="b">Second</p></template></div>';
  for (const { html } of await both(base, del, edit))
    assert.match(html, /<p id="b">Second<\/p>/);
});

test("twins paired by similarity still take the delete when the rows around them changed", async () => {
  const pads = (on) =>
    '<li><input type="checkbox"' + (on ? " checked" : "") + "> Pads</li>";
  const base = "<ul><li>First</li>" + pads() + pads() + "<li>Last</li></ul>";
  const del =
    "<ul><li>First edited</li>" + pads() + "<li>Last edited</li></ul>";
  const tick = "<ul><li>First</li>" + pads() + pads(1) + "<li>Last</li></ul>";
  for (const { html } of await both(base, del, tick))
    assert.equal(html.match(/Pads/g).length, 1, html);
});
