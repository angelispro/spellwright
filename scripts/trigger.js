/**
 * spellwright | trigger.js
 * Decides whether casting this activity should open the focused console.
 *
 * This is the most dangerous logic in the module: a false positive means an
 * unwanted prompt on every cast at the table. It is pure so it can be proved
 * without a running game, and it fails closed - anything it is unsure about
 * produces no prompt.
 *
 * Depends on Spellwright.classify (diagnostics.js), loaded before this file.
 */
globalThis.Spellwright ??= {};

/* spellwright: scoped */
// Everything below runs inside an IIFE so this file declares NOTHING in
// the global scope. Foundry loads module scripts as classic scripts, which
// all share one global: a top-level `const MODULE_ID` here collided with the
// same name in another installed module, and the redeclaration is a
// SyntaxError that kills the whole file. That is what stopped settings.js
// loading on a live server (2026-09-08), and the same shape had already
// killed console.js via a top-level `const { ApplicationV2 }`. The module's
// surface is globalThis.Spellwright and nothing else.
(() => {


/**
 * Do two lists of damage formulas describe a different result?
 * Whitespace-insensitive, because dnd5e composes formulas by joining parts and
 * the spacing is not meaningful.
 * @param {string[]} a
 * @param {string[]} b
 * @returns {boolean}
 */
function _formulasDiffer(a, b) {
  const norm = (list) => (list || []).map((f) => String(f ?? "").replace(/\s+/g, ""));
  const left = norm(a);
  const right = norm(b);
  if (left.length !== right.length) return true;
  return left.some((f, i) => f !== right[i]);
}
Spellwright.formulasDiffer = _formulasDiffer;

/**
 * Should casting this activity open the focused console?
 *
 * True only when the player wants prompts AND dnd5e would have cast silently
 * at base level AND a higher slot exists AND that higher slot would actually
 * change the result. Two reasons qualify: the casting method grants no slots
 * (innate, at-will), or the item forbids scaling and the GM has unlocked
 * forcing.
 *
 * @param {object} ctx       the classify() context, see diagnostics.js
 * @param {object} settings  { promptOnCast, allowItemForce }
 * @returns {boolean}
 */
function _shouldPrompt(ctx, settings) {
  const s = settings || {};
  if (s.promptOnCast !== true) return false;
  const { code } = Spellwright.classify(ctx);
  if (code === Spellwright.CODES.methodNoSlots) return true;
  // dnd5e would have asked, but its dialog was switched off before it could:
  // midi-qol's "auto consume resources" does this for every player cast. The
  // spell is the same silent base cast the module exists to catch.
  if (code === Spellwright.CODES.dialogSkipped) return true;
  if (code === Spellwright.CODES.itemLocked) return s.allowItemForce === true;
  return false;
}
Spellwright.shouldPrompt = _shouldPrompt;
})();
