// Sets one attribute, named and namespaced like `sample`, to `value`. The
// HTML parser accepts names that setAttribute refuses (Alpine's @click, Vue's
// :class), so such a name is copied as an attribute node instead.
export function setAttr(el, sample, value) {
  if (sample.namespaceURI) {
    el.setAttributeNS(sample.namespaceURI, sample.name, value);
    return;
  }
  try {
    el.setAttribute(sample.name, value);
  } catch (e) {
    if (!e || e.name !== "InvalidCharacterError") throw e;
    const attr = sample.cloneNode();
    attr.value = value;
    el.setAttributeNode(attr);
  }
}

// HTML boolean attributes mean the same thing however they are spelled.
export const BOOLEAN_ATTRS = new Set(
  "allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert ismap itemscope loop multiple muted nomodule novalidate open playsinline readonly required reversed selected".split(
    " ",
  ),
);

// A boolean attribute merges by presence: a side that only respelled it
// (checked to checked="checked") changed nothing. Returns undefined for any
// other attribute, else { value, source }: source names the side whose
// change of presence won (null when no side changed presence).
// hidden="until-found" is a state of its own, not a spelling of hidden.
export function mergeBooleanAttr(name, bv, lv, rv, policy = "remote") {
  if (!BOOLEAN_ATTRS.has(name)) return undefined;
  if (name === "hidden" && [bv, lv, rv].includes("until-found"))
    return undefined;
  const has = (v) => v != null;
  const lc = has(lv) !== has(bv),
    rc = has(rv) !== has(bv);
  if (lc && !rc) return { value: lv, source: "local" };
  if (rc && !lc) return { value: rv, source: "remote" };
  const spelled =
    rv === bv ? lv : lv === bv ? rv : policy === "local" ? lv : rv;
  return { value: spelled, source: lc ? "both" : null };
}
