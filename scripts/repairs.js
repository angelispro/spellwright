/**
 * spellwright | repairs.js
 * Corrections to dnd5e's own SRD spell scaling data.
 *
 * Measured on 2026-09-08 against an SRD 5.1 reference, comparing what dnd5e
 * computes at one slot above base against what the rules grant. Three spells
 * scale roughly DOUBLE what they should, and two that should scale do not scale
 * at all. Each entry below records the rule it restores.
 *
 * Only spells whose damage dnd5e actually models are listed. Flame Blade,
 * Spiritual Weapon and Arcane Hand carry empty damage parts, so there is no
 * scaling to correct: their damage is not authored, which is a content gap
 * rather than a scaling error. Chain Lightning's "+1 bolt" adds a target, not
 * dice, and no damage-part scaling can express it.
 *
 * Pure: plain data in, plain data out. Nothing here touches a document.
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
 * Keyed by spell name. Each part matcher names the activity type and the damage
 * type it applies to, so a repair cannot land on the wrong half of a two-part
 * spell if dnd5e reorders them.
 */
const SPELL_REPAIRS = Object.freeze({
  "Magic Missile": {
    rule: "+1 dart, each 1d4 + 1, per slot above 1st",
    was: "no scaling at all",
    parts: [{ activity: "damage", type: "force", scaling: { mode: "whole", number: 0, formula: "1d4 + 1" } }]
  },
  "Scorching Ray": {
    rule: "+1 ray of 2d6 per slot above 2nd",
    was: "no scaling at all",
    parts: [{ activity: "attack", type: "fire", scaling: { mode: "whole", number: 0, formula: "2d6" } }]
  },
  "Ice Storm": {
    rule: "+1d8 bludgeoning per slot above 4th; the cold damage does not scale",
    was: "the cold part also appended 1d8, so the spell grew by 2d8 per slot",
    parts: [{ activity: "save", type: "cold", scaling: { mode: "whole", number: 0, formula: "" } }]
  },
  "Flame Strike": {
    rule: "+1d6 to fire OR radiant, your choice, per slot above 5th",
    was: "both types scaled, so the spell grew by 2d6 per slot",
    note: "Radiant keeps the scaling. The rules let the caster choose; a data fix cannot ask.",
    parts: [{ activity: "save", type: "fire", scaling: { mode: "whole", number: 0, formula: "" } }]
  },
  // dnd5e 5.x writes these two as "(@item.level - 1) * 5". Foundry builds the
  // scaling Roll with no roll data, so @item.level reads as 0, and then
  // multiplies the trailing 5 by the slot increase: a 3rd-level False Life
  // grants 1d4 - 6, and an upcast Aid LOWERS hit points. Verified live in
  // dnd5e 5.2.5 on 2026-10-11. A plain "5" is what the 2024 versions use.
  "False Life": {
    rule: "+5 temporary hit points per slot above 1st",
    was: "upcasting lowered the temporary hit points, going negative from 3rd level",
    parts: [{ activity: "heal", type: "temphp", scaling: { mode: "whole", number: 0, formula: "5" } }]
  },
  "Aid": {
    rule: "+5 hit points per slot above 2nd",
    was: "upcasting lowered the target's hit points instead of raising them",
    parts: [{ activity: "heal", type: "healing", scaling: { mode: "whole", number: 0, formula: "5" } }]
  },
  "Delayed Blast Fireball": {
    rule: "+1d6 fire per slot above 7th; the 1d6 the bead gains each turn does not scale",
    was: "the per-turn 1d6 also grew, to 2d6 per turn at 8th level",
    parts: [{ activity: "damage", type: "", scaling: { mode: "whole", number: 0, formula: "" } }]
  },
  "Wall of Ice": {
    rule: "+2d6 on appearance and +1d6 for passing through, per slot above 6th",
    was: "the passing-through damage also grew by 2d6",
    parts: [{ activity: "damage", type: "", scaling: { mode: "whole", number: 1, formula: "" } }]
  }
});
Spellwright.SPELL_REPAIRS = SPELL_REPAIRS;

/**
 * Which damage parts of one spell need correcting, and to what.
 *
 * @param {string} spellName
 * @param {object[]} activities  [{ type, parts: [{ types: string[], scaling }] }]
 * @returns {object[]} [{ activityIndex, partIndex, scaling, rule }]
 */
function _repairPlan(spellName, activities) {
  const repair = SPELL_REPAIRS[spellName];
  if (!repair) return [];
  const plan = [];
  (activities || []).forEach((act, activityIndex) => {
    (act?.parts || []).forEach((part, partIndex) => {
      const types = (part?.types || []).join("/");
      for (const want of repair.parts) {
        if (want.activity !== act?.type) continue;
        if (want.type !== types) continue;
        const sc = part?.scaling || {};
        const same = (sc.mode ?? "") === want.scaling.mode
          && (sc.number ?? 0) === want.scaling.number
          && (sc.formula ?? "") === want.scaling.formula;
        if (same) continue;
        plan.push({ activityIndex, partIndex, scaling: { ...want.scaling }, rule: repair.rule });
      }
    });
  });
  return plan;
}
Spellwright.repairPlan = _repairPlan;

/**
 * 2014 spells that gain one target per slot, whose SRD data stores the target
 * count as a bare number. dnd5e scales a count natively when it is a formula
 * using @item.level, which rises with the slot (dnd5e.mjs:20791); its own 2024
 * Bless is "2 + @item.level". The 2014 pack just never used it.
 */
const TARGET_SCALERS = Object.freeze(["Animal Friendship", "Bane", "Banishment", "Bless",
  "Blindness/Deafness", "Charm Person", "Command", "Enhance Ability", "Fly", "Heroism",
  "Hold Monster", "Hold Person", "Invisibility", "Longstrider"]);
Spellwright.TARGET_SCALERS = TARGET_SCALERS;

/**
 * The target-count formula a spell should have, or null to leave it alone.
 * Only a bare whole number is ever rewritten: anything already a formula was
 * put there by someone on purpose.
 *
 * @param {string} spellName
 * @param {string|number} count  the item's current target count
 * @param {number} baseLevel     the spell's own level
 * @returns {string|null}
 */
function _targetCountPlan(spellName, count, baseLevel) {
  if (!TARGET_SCALERS.includes(spellName)) return null;
  if (!/^\d+$/.test(String(count ?? "").trim())) return null;
  const k = Number(count) - (Number(baseLevel) || 0);
  if (k > 0) return `${k} + @item.level`;
  if (k < 0) return `@item.level - ${-k}`;
  return "@item.level";
}
Spellwright.targetCountPlan = _targetCountPlan;

/** Every spell name this module knows how to correct. */
function _repairableSpells() {
  return Object.keys(SPELL_REPAIRS);
}
Spellwright.repairableSpells = _repairableSpells;
})();
