/**
 * spellwright | scaling.js
 * The small amount of arithmetic the module owns.
 *
 * Deliberately does NOT include scaled damage formulas: those come from
 * dnd5e's own activity.getDamageConfig({ scaling }), never from here.
 *
 * Pure: no Foundry API.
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
 * How many levels above its base a spell is being cast at.
 * @param {number} slotLevel
 * @param {number} spellLevel
 * @returns {number} zero or more
 */
function _scalingDelta(slotLevel, spellLevel) {
  return Math.max(0, (Number(slotLevel) || 0) - (Number(spellLevel) || 0));
}
Spellwright.scalingDelta = _scalingDelta;

/**
 * Wrap a damage formula so it deals half, rounded down.
 * Always parenthesised: "3d4 + 3" halved without parentheses would halve only
 * the bonus.
 * @param {string} formula
 * @returns {string} "" when there was nothing to halve
 */
function _halveFormula(formula) {
  const f = String(formula ?? "").trim();
  if (!f) return "";
  return `floor((${f}) / 2)`;
}
Spellwright.halveFormula = _halveFormula;

/**
 * "1st", "2nd", "3rd", "4th". Spell levels only go to 9, so the teen exception
 * never arises, but the general rule is cheap to write correctly.
 * @param {number} n
 * @returns {string}
 */
function _ordinal(n) {
  const num = Number(n) || 0;
  const rem100 = num % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${num}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[num % 10] || "th";
  return `${num}${suffix}`;
}
Spellwright.ordinal = _ordinal;
})();
