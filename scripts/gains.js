/**
 * spellwright | gains.js
 * What each upcastable SRD 5.1 spell gains from a higher slot, for the spells
 * dnd5e does not compute.
 *
 * About half of all upcastable spells scale something other than dice: targets,
 * duration, creatures, a radius, a success condition. dnd5e has no number to
 * roll for those, so the console could only say "scales, not automated". This
 * table lets it say "+2 targets" instead, and lets the cast announce it.
 *
 * Two tables, 2014 and 2024, because the same spell name can scale differently
 * (Spiritual Weapon is per slot under 2024, per two under 2014). Callers pass
 * the item's source rules; anything other than "2024" reads the 2014 table.
 *
 * The unit words and step texts here are rules content in English, the same as
 * the spell descriptions they summarise. The sentence templates around them
 * live in lang/en.json.
 *
 * Pure: plain data in, plain data out.
 */
globalThis.Spellwright ??= {};

/* spellwright: scoped */
(() => {
/** One more of something per slot (or per `every` slots) above the base. */
/** `base`: how many the spell has at its own level, so a count can be told in all ("+2 darts, 5 in all"). */
const per = (n, unit, plural, every = 1, base = null) => ({ kind: "per", every, parts: [{ n, unit, plural: plural ?? `${unit}s`, ...(base ? { base } : {}) }] });
/** Dice per slot. */
const dice = (n, die, unit, every = 1) => ({ kind: "per", every, parts: [{ n, die, unit, plural: unit }] });
/** Named steps: the highest step at or below the slot applies. */
const steps = (...pairs) => ({ kind: "steps", steps: pairs.map(([at, text]) => ({ at, text })) });
/** A sentence that depends only on the slot level itself. */
const level = (text) => ({ kind: "level", text });

const SPELL_GAINS = Object.freeze({
  // 1st
  "Animal Friendship": per(1, "beast"),
  "Bane": per(1, "target"),
  "Bless": per(1, "target"),
  "Charm Person": per(1, "target"),
  "Command": per(1, "target"),
  "Create or Destroy Water": { kind: "per", every: 1, join: " or ", parts: [
    { n: 10, unit: "gallon", plural: "gallons" }, { n: 5, unit: "ft of cube", plural: "ft of cube" }] },
  "Fog Cloud": per(20, "ft of radius", "ft of radius"),
  "Heroism": per(1, "target"),
  "Hunter's Mark": steps([3, "concentration up to 8 hours"], [5, "concentration up to 24 hours"]),
  "Longstrider": per(1, "target"),
  "Magic Missile": per(1, "dart", undefined, 1, 3),
  // 2nd
  "Animal Messenger": per(48, "hour of duration", "hours of duration"),
  "Blindness/Deafness": per(1, "target"),
  "Enhance Ability": per(1, "target"),
  "Flame Blade": dice(1, "d6", "damage", 2),
  "Hold Person": per(1, "humanoid"),
  "Invisibility": per(1, "target"),
  "Magic Weapon": steps([4, "the bonus becomes +2"], [6, "the bonus becomes +3"]),
  "Scorching Ray": per(1, "ray", undefined, 1, 3),
  "Spiritual Weapon": dice(1, "d8", "damage", 2),
  // 3rd
  "Animate Dead": per(2, "undead", "undead"),
  "Bestow Curse": steps([4, "concentration up to 10 minutes"], [5, "8 hours, no concentration"],
    [7, "24 hours, no concentration"], [9, "until dispelled, no concentration"]),
  "Conjure Animals": steps([5, "twice as many creatures"], [7, "three times as many creatures"],
    [9, "four times as many creatures"]),
  "Counterspell": level("automatically counters a spell of {level} level or lower"),
  "Dispel Magic": level("automatically ends effects of {level} level or lower"),
  "Fly": per(1, "target"),
  "Magic Circle": per(1, "hour of duration", "hours of duration"),
  "Major Image": steps([6, "lasts until dispelled, no concentration"]),
  // 4th
  "Banishment": per(1, "target"),
  "Confusion": per(5, "ft of radius", "ft of radius"),
  "Conjure Minor Elementals": steps([6, "twice as many creatures"], [8, "three times as many creatures"]),
  "Conjure Woodland Beings": steps([6, "twice as many creatures"], [8, "three times as many creatures"]),
  "Dominate Beast": steps([5, "concentration up to 10 minutes"], [6, "concentration up to 1 hour"],
    [7, "concentration up to 8 hours"]),
  "Private Sanctum": per(100, "ft of cube", "ft of cube"),
  // 5th
  "Animate Objects": per(2, "object"),
  "Arcane Hand": { kind: "per", every: 1, join: ", ", parts: [
    { n: 2, die: "d8", unit: "clenched fist damage", plural: "clenched fist damage" },
    { n: 2, die: "d6", unit: "grasping hand damage", plural: "grasping hand damage" }] },
  "Conjure Elemental": per(1, "challenge rating", "challenge rating"),
  "Creation": per(5, "ft of cube", "ft of cube"),
  "Dominate Person": steps([6, "concentration up to 10 minutes"], [7, "concentration up to 1 hour"],
    [8, "concentration up to 8 hours"]),
  "Geas": steps([7, "lasts 1 year"], [9, "lasts until ended by remove curse, greater restoration or wish"]),
  "Hold Monster": per(1, "target"),
  "Modify Memory": steps([6, "reach back 7 days"], [7, "reach back 30 days"], [8, "reach back 1 year"],
    [9, "reach any point in the target's past"]),
  "Planar Binding": steps([6, "lasts 10 days"], [7, "lasts 30 days"], [8, "lasts 180 days"],
    [9, "lasts a year and a day"]),
  // 6th
  "Chain Lightning": per(1, "bolt"),
  "Conjure Fey": per(1, "challenge rating", "challenge rating"),
  "Create Undead": steps([7, "four ghouls"], [8, "five ghouls, or two ghasts or wights"],
    [9, "six ghouls, three ghasts or wights, or two mummies"]),
  "Globe of Invulnerability": per(1, "spell level blocked", "spell levels blocked"),
  "Mass Suggestion": steps([7, "lasts 10 days"], [8, "lasts 30 days"], [9, "lasts a year and a day"]),
  // 7th, 8th
  "Conjure Celestial": steps([9, "a celestial of challenge rating 5 or lower"]),
  "Etherealness": per(3, "creature"),
  "Dominate Monster": steps([9, "concentration up to 8 hours"])
});
Spellwright.SPELL_GAINS = SPELL_GAINS;

/**
 * The 2024 rules, read from dnd5e's own spells24 pack on 2026-10-01.
 *
 * Starts from the 2014 table and records only what differs. The differences are
 * real: Spiritual Weapon gains 1d8 every slot rather than every second one,
 * Magic Weapon reaches +2 a level earlier, Major Image needs only a 4th-level
 * slot, the conjure spells scale damage instead of creature count, and
 * Counterspell no longer upcasts at all.
 */
const SPELL_GAINS_2024 = Object.freeze((() => {
  const t = { ...SPELL_GAINS };
  for (const gone of ["Counterspell", "Conjure Animals", "Conjure Minor Elementals",
    "Conjure Woodland Beings", "Conjure Celestial", "Flame Blade"]) delete t[gone];
  return Object.assign(t, {
    "Hex": steps([2, "concentration up to 4 hours"], [3, "concentration up to 8 hours"],
      [5, "concentration up to 24 hours"]),
    "Hideous Laughter": per(1, "target"),
    "Jump": per(1, "target"),
    "Find Steed": level("the steed's stat block uses {level} level"),
    "Magic Weapon": steps([3, "the bonus becomes +2"], [6, "the bonus becomes +3"]),
    "Spider Climb": per(1, "target"),
    "Spiritual Weapon": dice(1, "d8", "damage"),
    "Gaseous Form": per(1, "target"),
    "Major Image": steps([4, "lasts until dispelled, no concentration"]),
    "Charm Monster": per(1, "target"),
    "Freedom of Movement": per(1, "target"),
    "Giant Insect": level("the insect's stat block uses {level} level"),
    "Ice Storm": dice(1, "d10", "bludgeoning damage"),
    "Animate Objects": { kind: "per", every: 1, join: " / ", parts: [
      { n: 1, die: "d4", unit: "slam damage (Medium or smaller)" },
      { n: 1, die: "d6", unit: "(Large)" }, { n: 1, die: "d12", unit: "(Huge)" }] },
    "Conjure Elemental": dice(1, "d8", "damage"),
    "Geas": steps([7, "lasts 365 days"], [9, "lasts until ended by remove curse, greater restoration or wish"]),
    "Modify Memory": steps([6, "reach back 7 days"], [7, "reach back 30 days"], [8, "reach back 365 days"],
      [9, "reach any point in the target's past"]),
    "Planar Binding": steps([6, "lasts 10 days"], [7, "lasts 30 days"], [8, "lasts 180 days"],
      [9, "lasts 366 days"]),
    "Summon Dragon": level("the dragon's stat block uses {level} level"),
    "Conjure Fey": dice(1, "d12", "damage"),
    "Mass Suggestion": steps([7, "lasts 10 days"], [8, "lasts 30 days"], [9, "lasts 366 days"])
  });
})());
Spellwright.SPELL_GAINS_2024 = SPELL_GAINS_2024;

/** dnd5e's own identifier rule: "Hunter's Mark" -> "hunters-mark". Verified to
 * equal system.identifier for every name in both tables (2026-10-11). */
const slug = (s) => String(s ?? "").toLowerCase().replace(/[\u2019']/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * The key a table uses for this spell, by its name or, failing that, by its
 * system.identifier. A spell renamed on a sheet ("Magic Missile (CPR)",
 * "Find Familiar (Skittles only)") keeps its identifier, so it still matches.
 *
 * @param {string} name
 * @param {string} identifier   the item's system.identifier
 * @param {string[]} keys       the table's keys
 * @returns {string|null}
 */
function _canonicalSpellName(name, identifier, keys) {
  const list = keys ?? [];
  if (list.includes(name)) return name;
  const id = String(identifier ?? "").trim() || slug(name);
  return list.find((k) => slug(k) === id) ?? null;
}
Spellwright.canonicalSpellName = _canonicalSpellName;

/** The gains table for these source rules. */
const tableFor = (rules) => (rules === "2024" ? SPELL_GAINS_2024 : SPELL_GAINS);

/**
 * Does the gains table know this spell? Used as a "this spell scales" signal
 * alongside the description, because chris-premades ships its spells with blank
 * descriptions and the description check then finds nothing.
 *
 * @param {string} name
 * @param {object} [opts] { identifier, rules }
 * @returns {boolean}
 */
function _knownToScale(name, opts = {}) {
  return !!_canonicalSpellName(name, opts.identifier, Object.keys(tableFor(opts.rules)));
}
Spellwright.knownToScale = _knownToScale;

/**
 * What this spell gains at this slot, as words.
 *
 * @param {string} spellName
 * @param {number} baseLevel   the spell's own level
 * @param {number} slotLevel   the slot being spent
 * @param {object} [opts]
 * @param {string} [opts.rules]    the item's source rules; "2024" picks that table
 * @param {string} [opts.identifier] the item's system.identifier, for renamed spells
 * @param {Function} [opts.ordinal]  1 -> "1st", injected so this stays pure
 * @returns {string|null} null when the table has nothing to say: unknown spell,
 *   a slot at or below base, or a stepped spell below its first step
 */
function _gainAtSlot(spellName, baseLevel, slotLevel, opts = {}) {
  const table = tableFor(opts.rules);
  const gain = table[_canonicalSpellName(spellName, opts.identifier, Object.keys(table))];
  const base = Number(baseLevel) || 0;
  const slot = Number(slotLevel) || 0;
  if (!gain || slot <= base) return null;
  const delta = slot - base;
  // 0.19.2: every word goes through the table's translation when one is loaded (Spellwright.gainWord, lang/en.json
  // SPELLWRIGHT.GainWords), else stays as written here. Injected, so this file stays pure.
  const w = opts.word ?? Spellwright.gainWord ?? ((x) => x);
  const inAll = opts.inAll ?? Spellwright.gainInAll ?? ((word, n) => `${word}, ${n} in all`);

  if (gain.kind === "per") {
    const times = Math.floor(delta / (gain.every || 1));
    if (times < 1) return null;
    return gain.parts.map((p) => {
      const total = p.n * times;
      if (p.die) return `+${total}${p.die} ${w(p.unit)}`;
      // 0.19.1: a count the card header gives at base (dnd5e's "3 Darts") is told in all too, so the two never disagree.
      const word = `+${total} ${w(total === 1 ? p.unit : p.plural)}`;
      return p.base ? inAll(word, p.base + total) : word;
    }).join(gain.join ?? ", ");
  }
  if (gain.kind === "steps") {
    const hit = gain.steps.filter((s) => s.at <= slot).pop();
    return hit ? w(hit.text) : null;
  }
  if (gain.kind === "level") {
    const ordinal = opts.ordinal ?? ((n) => String(n));
    return w(gain.text).replace("{level}", ordinal(slot));
  }
  return null;
}
Spellwright.gainAtSlot = _gainAtSlot;
})();
