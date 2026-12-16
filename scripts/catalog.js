/**
 * spellwright | catalog.js
 * Turns the raw list of an actor's castable entries into the browse list.
 *
 * The caller builds the raw entries from live documents; this file only
 * filters, annotates and orders them.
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
 * Filter cantrips out, mark what can actually be upcast, and order the list.
 * @param {object[]} entries  { id, name, level, source, itemName, scalingAllowed }
 * @param {object} settings   { allowItemForce }
 * @returns {object[]} entries plus { upcastable }
 */
function _buildCatalog(entries, settings) {
  const allowForce = (settings || {}).allowItemForce === true;
  return (entries || [])
    .filter((e) => e && Number(e.level) > 0)
    .map((e) => ({
      ...e,
      upcastable: e.source === "item" ? (e.scalingAllowed === true || allowForce) : true
    }))
    .sort((a, b) =>
      a.level - b.level ||
      a.name.localeCompare(b.name) ||
      (a.source === "item" ? 1 : 0) - (b.source === "item" ? 1 : 0)
    );
}
Spellwright.buildCatalog = _buildCatalog;

/**
 * The entries a slot of this level can cast.
 * @param {object[]} catalog  output of buildCatalog
 * @param {number} slotLevel
 * @returns {object[]}
 */
function _entriesForSlot(catalog, slotLevel) {
  const lvl = Number(slotLevel) || 0;
  return (catalog || []).filter((e) => Number(e.level) <= lvl);
}
Spellwright.entriesForSlot = _entriesForSlot;

/**
 * The entry that should be selected, given what is currently shown.
 *
 * A selection made against one slot level can be invalidated by choosing a
 * lower one: the entry leaves the filtered list but the id survives. Casting
 * on a stale id would spend a slot below the spell's own level, so the id is
 * only honoured while it is still in the list.
 *
 * @param {object[]} shown      entries currently listed
 * @param {string|null} selectedId
 * @returns {string|null} the surviving selection, or the first entry, or null
 */
function _resolveSelection(shown, selectedId) {
  const list = shown || [];
  if (selectedId && list.some((e) => e.id === selectedId)) return selectedId;
  return list[0]?.id ?? null;
}
Spellwright.resolveSelection = _resolveSelection;

/**
 * Keep only the entries a slot actually buys something for.
 *
 * Browse mode answers "what does this slot get me?", so an entry that rolls
 * exactly what it rolls at its own base level is noise: it is being cast, not
 * upcast. A locked item-cast entry is dropped for the same reason, since the
 * console will refuse to force it.
 *
 * Focused mode never calls this: it is opened for one spell and must always
 * show that spell.
 *
 * @param {object[]} contexts  entry render contexts carrying { changed, upcastable }
 * @returns {object[]}
 */
function _upcastableOnly(contexts) {
  // An item that may be pushed past its level stays above that level even when
  // no gain can be computed: browse mode is the only way to force one.
  return (contexts || []).filter((c) => c && c.upcastable !== false
    && (c.changed === true || ((c.scalesText === true || c.isItem === true) && c.aboveBase !== false)));
}
Spellwright.upcastableOnly = _upcastableOnly;

/**
 * How high an item's own Cast activity reaches with its own charges, and what
 * each level above its own costs.
 *
 * dnd5e 5.3 upcasts such an item by itself: its Wand of Fireballs offers 3rd
 * to 9th and pays one charge for each level above 3rd. A console cast that
 * also spent a slot made the player pay twice (live, 2026-10-24). This mirrors
 * dnd5e's rules (dnd5e.mjs:15955-15968 for the levels, 4462 and 4496 for the
 * cost) so the console offers exactly the levels the item pays for itself, and
 * never one it lacks the charges for.
 *
 * @param {object} own
 * @param {number} own.level          the level the activity casts at
 * @param {number|null} own.maxSteps  consumption.scaling.max as a number, null when
 *                                    blank (no cap); dnd5e's top is level + max - 1
 * @param {object[]} own.targets      one per consumption target:
 *   { scales: boolean,              the cost (or the slot level) rises with the level
 *     base: number|null,            cost at the activity's own level; null when it
 *                                   cannot be counted (dice, an unknown formula)
 *     perStep: number,              extra cost per level above it
 *     available: number|null }      what is left to spend; null when not countable
 * @returns {{paysPerLevel: boolean, top: number, charges: Object<number, number|null>}}
 *   paysPerLevel: some target pays for the higher level, so no slot is needed;
 *   top: the highest level it reaches now (its own level when none above);
 *   charges[level]: what the countable targets cost there, null when none counts.
 */
function _itemReach(own) {
  const level = Number(own?.level) || 0;
  const targets = Array.isArray(own?.targets) ? own.targets : [];
  const paysPerLevel = targets.some((t) => t?.scales === true);
  const steps = own?.maxSteps;
  const cap = (steps === null || steps === undefined) ? 9 : Math.min(9, level + Number(steps) - 1);
  const charges = {};
  let top = level;
  for (let at = level + 1; at <= cap; at++) {
    let counted = 0, any = false, short = false;
    for (const t of targets) {
      // A cost the module cannot count limits nothing here: dnd5e refuses the
      // cast itself if it falls short, and no slot was spent on the way.
      if (!Number.isFinite(t?.base) || !Number.isFinite(t?.available)) continue;
      const cost = t.base + (Number(t.perStep) || 0) * (at - level);
      if (cost > t.available) { short = true; break; }
      counted += cost; any = true;
    }
    if (short) break;
    top = at;
    charges[at] = any ? counted : null;
  }
  return { paysPerLevel, top, charges };
}
Spellwright.itemReach = _itemReach;

/**
 * Does this entry, at this level, cast the item's own way: the item pays for
 * the higher level with its own charges, so the console spends NO slot?
 * Only an item whose activity allows scaling and pays per level qualifies;
 * reach (enough charges) is a separate question, see itemReaches.
 * @param {object} entry  a catalog entry carrying `reach` from itemReach
 * @param {number} level
 * @returns {boolean}
 */
function _castsOwnWay(entry, level) {
  return entry?.source === "item" && entry.scalingAllowed === true
    && entry.reach?.paysPerLevel === true && Number(level) > Number(entry.level);
}
Spellwright.castsOwnWay = _castsOwnWay;

/**
 * Can the item reach this level on its own charges? Fails closed: an entry
 * with no reach recorded reaches nothing above its own level.
 * @param {object} entry
 * @param {number} level
 * @returns {boolean}
 */
function _itemReaches(entry, level) {
  return Number(level) <= (Number(entry?.reach?.top) || Number(entry?.level) || 0);
}
Spellwright.itemReaches = _itemReaches;
/**
 * When the chosen slot adds nothing (owner's pick 5 B, 2026-11-20): the next slot size where something gains,
 * and whether the actor has slots of that size. `gainsAt(level)` returns the entries that gain there, best
 * first. Null when nothing gains at any size. Pure apart from `gainsAt`.
 * @returns {{level:number, gains:{name:string, gain:string}[], more:number, have:boolean, left:number}|null}
 */
function _whereItHelps(fromLevel, rail, gainsAt, top = 9) {
  for (let level = (Number(fromLevel) || 0) + 1; level <= top; level++) {
    const list = gainsAt(level) ?? [];
    if (!list.length) continue;
    const row = (rail ?? []).find((s) => s.level === level);
    return {
      level, gains: list.slice(0, 3).map((e) => ({ name: e.name, gain: e.gain })), more: Math.max(0, list.length - 3),
      have: !!row, left: Number(row?.value) || 0
    };
  }
  return null;
}
Spellwright.whereItHelps = _whereItHelps;

})();
