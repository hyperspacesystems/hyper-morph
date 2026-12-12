/**
 * attr-mode.js: how one attribute value merges when both sides changed it.
 * The merge and the result check both read values through attrMode, so a
 * value merged by words is also counted by words.
 */

// Attributes that hold prose: two edits to different words both land.
export const PROSE_ATTRS = new Set([
  "alt",
  "title",
  "aria-label",
  "placeholder",
]);

const GUESS_KEY = { "one-of-many": "oneOfMany", json: "json", words: "words" };

/**
 * False when options.guess, or a merge-literal attribute on el or any
 * ancestor, turns this guess off. An empty merge-literal turns off every
 * guess; otherwise it lists the ones it turns off.
 */
export function guessAllowed(el, kind, guess) {
  if (guess && guess[GUESS_KEY[kind]] === false) return false;
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const v = n.getAttribute("merge-literal");
    if (v == null) continue;
    const t = v.trim();
    if (!t || t.split(/\s+/).includes(kind)) return false;
  }
  return true;
}

function unsafeNumber(x) {
  if (typeof x === "number")
    return Number.isInteger(x) && !Number.isSafeInteger(x);
  if (x && typeof x === "object") return Object.values(x).some(unsafeNumber);
  return false;
}

/** "object" or "array" when the value is strict JSON of that shape, else null. */
export function jsonShape(v) {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (t[0] !== "{" && t[0] !== "[") return null;
  try {
    const x = JSON.parse(t);
    // A number past what a double holds exactly would come back rounded.
    if (unsafeNumber(x)) return null;
    return Array.isArray(x)
      ? "array"
      : x && typeof x === "object"
        ? "object"
        : null;
  } catch {
    return null;
  }
}

/**
 * How the attribute name merges on els (the elements holding it, any side,
 * nulls allowed) with these values: "tokens", "max", "json", "words", or
 * null for a whole value. A declaration from rules.attributeMerge wins when
 * every element agrees on it ("whole" turns the guesses off); otherwise
 * prose attributes merge by words and data attributes holding JSON of one
 * shape on every side merge by key, unless a guess is turned off.
 */
export function attrMode(els, name, values, rules) {
  const present = els.filter(Boolean);
  if (!present.length || name === "class" || name === "style") return null;
  if (typeof rules.attributeMerge === "function") {
    const kinds = present.map((x) => rules.attributeMerge(x, name) ?? null);
    if (kinds.some((k) => k !== kinds[0])) return null;
    if (kinds[0] === "whole") return null;
    if (kinds[0] === "json")
      return values.every((v) => v == null || jsonShape(v)) ? "json" : null;
    if (kinds[0]) return kinds[0];
  }
  if (PROSE_ATTRS.has(name))
    return present.every((x) => guessAllowed(x, "words", rules.guess))
      ? "words"
      : null;
  if (name.startsWith("data-") && name !== "data-id") {
    const shapes = values.map(jsonShape);
    if (
      shapes[0] &&
      shapes.every((s) => s === shapes[0]) &&
      present.every((x) => guessAllowed(x, "json", rules.guess))
    )
      return "json";
  }
  return null;
}
