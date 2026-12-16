/**
 * spellwright | slots.js
 * Reads a plain copy of actor.system.spells into ordered slot rows.
 *
 * Pure: no Foundry API. dnd5e stores each row as { value, max, level, type },
 * keyed spell1..spell9 plus "pact" for warlocks.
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


/** One slot row, normalised. */
function _slotRow(key, row) {
  return {
    key,
    level: Number(row.level) || 0,
    value: Number(row.value) || 0,
    max: Number(row.max) || 0,
    type: row.type || "leveled",
    disabled: (Number(row.value) || 0) <= 0
  };
}

/**
 * Every slot row the actor actually owns, ordered by level.
 * A row with max 0 is not owned and never appears.
 * @param {object} spells  plain copy of actor.system.spells
 * @returns {object[]}
 */
function _slotRail(spells) {
  const out = [];
  for (const [key, row] of Object.entries(spells || {})) {
    if (!row || typeof row !== "object") continue;
    if (!Number(row.max)) continue;
    if (!Number(row.level)) continue;
    out.push(_slotRow(key, row));
  }
  out.sort((a, b) => a.level - b.level || (a.type === "pact" ? 1 : -1));
  return out;
}
Spellwright.slotRail = _slotRail;

/**
 * The slots that can legally cast a spell of the given base level. Levels below
 * the base are omitted entirely, not disabled: they are not a choice.
 * @param {number} spellLevel
 * @param {object} spells
 * @returns {object[]}
 */
function _castableSlots(spellLevel, spells) {
  const min = Number(spellLevel) || 0;
  return _slotRail(spells).filter((s) => s.level >= min);
}
Spellwright.castableSlots = _castableSlots;

/**
 * Is there an unspent slot strictly above this level? This is the cheap gate
 * the on-cast prompt runs before doing any formula work.
 * @param {number} spellLevel
 * @param {object} spells
 * @returns {boolean}
 */
function _hasHigherSlot(spellLevel, spells) {
  const min = Number(spellLevel) || 0;
  return _slotRail(spells).some((s) => s.level > min && s.value > 0);
}
Spellwright.hasHigherSlot = _hasHigherSlot;

/**
 * Which slot the console should open on.
 *
 * With a baseLevel (focused mode), prefer the cheapest UNSPENT slot above it.
 * Focused mode is only ever reached because a higher slot changes the result,
 * so opening on the base level would greet the player with "no scaling" and
 * contradict the reason the window appeared. Falls back to the first unspent
 * slot, then to the first slot at all, so a fully spent rail still selects
 * something rather than returning null and disabling the cast button.
 *
 * @param {object[]} slots      output of slotRail or castableSlots
 * @param {number|null} baseLevel  the focused spell's base level, or null in browse mode
 * @param {boolean} [preferHighest]  browse mode: open on the largest free slot
 * @returns {string|null}
 */
function _defaultSlotKey(slots, baseLevel, preferHighest) {
  const list = slots || [];
  const open = list.filter((s) => !s.disabled);
  const base = Number(baseLevel) || 0;
  if (base > 0) {
    const above = open.find((s) => s.level > base);
    if (above) return above.key;
  }
  // Browse mode asks what a slot buys, and the lowest slot a caster owns
  // usually buys nothing at all, so opening there shows an empty list. The
  // largest slot is the one most likely to have something to show.
  if (preferHighest && open.length) return open[open.length - 1].key;
  return (open[0] || list[0] || {}).key ?? null;
}
Spellwright.defaultSlotKey = _defaultSlotKey;

/**
 * The module's settings, or safe defaults if settings.js is not there.
 *
 * Lives in the FIRST script the manifest loads, on purpose. A console that
 * throws "Spellwright.settings is not a function" because a sibling file did
 * not load is a worse failure than one running on defaults: it takes the whole
 * window down at render time, where the player sees nothing but a broken
 * button. Reported live on 2026-09-03 at v0.2.0.
 *
 * Touches no Foundry API itself; it delegates to settings.js when that exists,
 * which is why it can sit in the pure layer.
 *
 * @returns {object}
 */
function _safeSettings() {
  try {
    if (typeof Spellwright.settings === "function") return Spellwright.settings();
  } catch (err) {
    /* fall through to defaults */
  }
  return Spellwright.SETTING_DEFAULTS ?? {
    promptOnCast: true, showDiagnostic: false, announceGains: true,
    allowItemForce: false, itemForceRollKey: "arcana", itemForceDC: 15, motion: "full",
    castRings: true
  };
}
Spellwright.safeSettings = _safeSettings;
})();
