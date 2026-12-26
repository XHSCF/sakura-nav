(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SAKURA_ADMIN_CORE = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const genericNameIds = new Set(["app", "online", "official", "site", "web"]);

  function slugify(value) {
    return String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 58);
  }

  function idFromUrl(value) {
    try {
      return slugify(new URL(value).hostname.replace(/^www\./, "").split(".").slice(0, -1).join("-"));
    } catch (_) {
      return "";
    }
  }

  function preferredSiteId(name, url) {
    const nameId = slugify(name);
    const urlId = idFromUrl(url);
    if (!nameId) return urlId;
    const weakAlphabeticId = /^[a-z]{1,3}$/.test(nameId) || genericNameIds.has(nameId);
    return weakAlphabeticId && urlId ? urlId : nameId;
  }

  // Keep the selected column while both cards share the active row.
  function activeSection(tops, anchor, atEnd, current = -1) {
    let index = atEnd ? tops.length - 1 : 0;
    while (index + 1 < tops.length && tops[index + 1] <= anchor) index++;
    if (current >= 0 && tops[current] === tops[index]) return current;
    while (index > 0 && tops[index - 1] === tops[index]) index--;
    return index;
  }

  function changedFields(submitted, current) {
    const edits = Object.fromEntries(Object.entries(current).filter(([key, value]) => submitted[key] !== value));
    // A partially retyped password must never be paired with a reset field.
    if ("passphrase" in edits || "passphraseConfirm" in edits) {
      edits.passphrase = current.passphrase;
      edits.passphraseConfirm = current.passphraseConfirm;
    }
    return edits;
  }

  return Object.freeze({ changedFields, slugify, idFromUrl, preferredSiteId, activeSection });
});
