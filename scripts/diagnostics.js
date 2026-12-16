/**
 * spellwright | diagnostics.js
 * Names the reason dnd5e would or would not have offered a slot choice.
 *
 * Read from dnd5e 5.2.5:
 *   requiresSpellSlot = isSpell && actor.system.spells && canScale   (dnd5e.mjs:9788)
 *   canScale          = level > 0 && CONFIG.DND5E.spellcasting[method]?.slots
 *                                                                   (dnd5e.mjs:20388)
 *   item-cast branch collapses the level range when scaling is not allowed
 *                                                                   (dnd5e.mjs:5850)
 *
 * Pure: no Foundry API. The caller resolves the four booleans from live
 * documents and passes plain data in.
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


/** The eight reasons. Codes double as the i18n key suffix. */
const CODES = Object.freeze({
  notApplicable: "notApplicable",
  cantrip: "cantrip",
  noSlotsLeft: "noSlotsLeft",
  noChange: "noChange",
  vanillaOffers: "vanillaOffers",
  itemLocked: "itemLocked",
  methodNoSlots: "methodNoSlots",
  dialogSkipped: "dialogSkipped"
});
Spellwright.CODES = CODES;

/**
 * Classify one activity.
 *
 * Precedence matters and is part of the contract. noSlotsLeft and noChange are
 * checked before vanillaOffers so the browse console can say something useful
 * about a spell dnd5e handles; this cannot affect the on-cast prompt, because
 * only itemLocked, methodNoSlots and dialogSkipped ever prompt.
 *
 * @param {object} ctx
 * @param {boolean} ctx.isSpell            activity belongs to a spell item
 * @param {number}  ctx.spellLevel         the spell's base level
 * @param {boolean} ctx.vanillaOffersSlots dnd5e would show its own slot picker
 * @param {boolean} ctx.itemCastLocked     item-cast, and the item forbids scaling
 * @param {boolean} ctx.hasHigherSlot      an unspent slot above the base exists
 * @param {boolean} ctx.wouldChange        a higher slot changes the result
 * @param {boolean} [ctx.dialogSkipped]    dnd5e would have asked, but something
 *                                         (midi-qol's auto consume) turned its
 *                                         dialog off and left the base slot
 * @returns {{code: string, i18nKey: string}}
 */
function _classify(ctx) {
  const c = ctx || {};
  let code;
  if (!c.isSpell) code = CODES.notApplicable;
  else if (!(Number(c.spellLevel) > 0)) code = CODES.cantrip;
  else if (!c.hasHigherSlot) code = CODES.noSlotsLeft;
  else if (!c.wouldChange) code = CODES.noChange;
  else if (c.vanillaOffersSlots) code = c.dialogSkipped === true ? CODES.dialogSkipped : CODES.vanillaOffers;
  else if (c.itemCastLocked) code = CODES.itemLocked;
  else code = CODES.methodNoSlots;
  return { code, i18nKey: `SPELLWRIGHT.Reason.${code}` };
}
Spellwright.classify = _classify;

/**
 * Does the spell's own text say it scales?
 *
 * Comparing scaled damage formulas finds only spells whose DICE grow. Measured
 * against dnd5e's own compendiums on 2026-09-08, that misses about half of all
 * genuinely upcastable spells: 46 of 87 in the 2014 pack and 55 of 110 in the
 * 2024 pack, including Magic Missile, Scorching Ray, Bless, Bane, Hold Person,
 * Chain Lightning and Spiritual Weapon. They scale by adding targets, duration,
 * creatures or a check level, none of which is a damage formula.
 *
 * The description is the reliable signal for those, but it takes FOUR patterns,
 * not one. Checked against a 92-spell SRD 5.1 reference on 2026-09-08, a naive
 * two-pattern version missed five: Conjure Animals, Conjure Minor Elementals and
 * Conjure Woodland Beings say "using CERTAIN higher-level spell slots", while
 * Create Undead and Conjure Celestial name the slot outright, as in "using a
 * 7th-level spell slot". The 2024 pack phrases every one of its 110 consistently
 * and needs only the first two.
 *
 * Pure: takes the description text, not a document.
 *
 * @param {string} text  the spell's description, markup included
 * @returns {boolean}
 */
const UPCAST_TEXT = new RegExp([
  "at higher level",                                          // 2014: "At Higher Levels."
  "using (?:a|an|certain) (?:[\\w-]+ )?higher[- ]level spell slot", // "using certain higher-level spell slots"
  "using a spell slot of",                                    // "using a spell slot of 2nd level or higher"
  "using an? \\d+(?:st|nd|rd|th)[- ]level spell slot"           // "using a 7th-level spell slot"
].join("|"), "i");
function _scalesByDescription(text) {
  return UPCAST_TEXT.test(String(text ?? "").replace(/<[^>]+>/g, " "));
}
Spellwright.scalesByDescription = _scalesByDescription;
})();
