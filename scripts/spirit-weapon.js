/**
 * spellwright | spirit-weapon.js
 * A summoned Spiritual Weapon carries its own attack, at the level it was cast.
 *
 * chris-premades summons the weapon as a token with nothing to swing: its attack
 * is a follow-up on the CASTER's spell, which scales properly. A player who
 * selects the weapon itself finds an empty inventory, or the fixed "Attack" a GM
 * once added to the world actor by hand, which never grows. This gives the
 * summoned token one attack of its own, with the caster's spell attack bonus and
 * the damage the slot bought, read from the caster's own follow-up so the two
 * can never disagree (2014's die every second slot level, 2024's every level).
 *
 * The summon's world actor is never written to, only its token, and only by the
 * active GM. It is written when chris-premades stamps the cast on the caster's
 * effect (castData), which is after the token stands and the one moment the cast
 * level is known for certain.
 *
 * A hero also gets the same attack in their own inventory while the spell lasts
 * (the owner, 2026-12-15). Pressing it plays the spell's own follow-up, the one
 * chris-premades measures from the weapon and rolls at the cast's level; it goes
 * when the spell's effect does.
 */
globalThis.Spellwright ??= {};

/* spellwright: scoped */
(() => {

const CPR = "chris-premades";
const OURS = "spellwrightSpirit";   // marks our own write to the effect, so it is not read as a cast
const FLAG = "spiritWeapon";
const going = new Set();   // the effect and its token go together: ask for each copy's deletion once
const HELD = "spiritHeld";   // the copy in the caster's own inventory: { level, effect, item }

/** The summon's caster effect, just stamped with its cast: what was cast and which tokens stand. Null for anything else. Pure. */
function _spiritCast(effect, changes = null) {
  const f = effect?.flags?.[CPR];
  if (f?.info?.identifier !== "spiritualWeapon" || !f.castData) return null;
  // A second cast at the same level changes only the list of tokens: its castData is the same as before.
  if (changes && !changes.flags?.[CPR]?.castData && !changes.flags?.[CPR]?.summons?.ids) return null;
  const tokens = [];
  for (const [name, ids] of Object.entries(f.summons?.ids ?? {})) {
    (ids ?? []).forEach((id, i) => tokens.push({ token: id, scene: f.summons?.scenes?.[name]?.[i] ?? null }));
  }
  const base = Number(f.castData.baseLevel) || 2;
  const level = Math.max(base, Number(f.castData.castLevel) || base);
  return tokens.length ? { tokens, level, scaling: level - base, itemUuid: f.castData.itemUuid ?? null } : null;
}

/** The caster's own swing on this spell. */
function _spiritSwing(item) {
  const id = item?.flags?.[CPR]?.activityIdentifiers?.spiritualWeaponAttack;
  return item?.system?.activities?.get?.(id) ?? null;
}

/**
 * The weapon's attack as item data. `attack` and `damage` are finished formulas (the weapon has no wisdom or
 * proficiency of its own to read them from). Pure.
 */
function _spiritWeaponData({ name, img, attack, damage, types = ["force"], level, reach = 5, description = "" }) {
  return {
    name, img, type: "weapon",
    system: {
      description: { value: description },
      type: { value: "natural" }, equipped: true, identified: true, proficient: 1, quantity: 1,
      properties: ["mgc"],
      range: { value: null, reach, units: "ft" },
      activities: {
        spiritWeapon0000: {
          _id: "spiritWeapon0000", type: "attack", name: "",
          activation: { type: "bonus", value: 1, override: true },
          range: { override: true, value: String(reach), units: "ft" },
          target: { override: true, prompt: false, affects: { type: "creature", count: "1", choice: false } },
          attack: { ability: "none", bonus: String(attack), flat: true, type: { value: "melee", classification: "spell" } },
          damage: { includeBase: false, parts: [{ custom: { enabled: true, formula: String(damage) }, types }] }
        }
      }
    },
    flags: { spellwright: { [FLAG]: { level } } }
  };
}

/** The items the new attack replaces: one this file made before, and a weapon (or an "Attack") added by hand. Pure. */
function _spiritStale(items) {
  return [...(items ?? [])].filter((i) => i.flags?.spellwright?.[FLAG] || i.type === "weapon"
    || (i.type === "feat" && /^(attack|spiritual weapon)$/i.test(String(i.name ?? "").trim()))).map((i) => i.id);
}

/** Formula parts with the caster's numbers written in. */
function _written(parts, data) {
  const join = (parts ?? []).filter((p) => String(p ?? "").trim() !== "").join(" + ");
  return Roll.replaceFormulaData(join, data ?? {}, { missing: "0" }).replace(/\+\s*-/g, "- ").replace(/\s+/g, " ").trim();
}

/** What the caster's swing rolls at this many levels above base. */
function _spiritNumbers(swing, scaling) {
  // A copy of the spell marked as cast at that level, as dnd5e itself scales a cast, so every reader of the scaling agrees.
  const item = swing.item.clone({ "flags.dnd5e.scaling": scaling }, { keepId: true });
  const act = item.system.activities.get(swing.id);
  const hit = act.getAttackData();
  const rolls = act.getDamageConfig().rolls ?? [];
  return {
    attack: _written(hit.parts, hit.data) || "0",
    damage: _written(rolls.flatMap((r) => r.parts ?? []), rolls[0]?.data ?? act.getRollData()) || "1d8",
    types: [...new Set(rolls.flatMap((r) => [...(r.options?.types ?? []), r.options?.type]).filter(Boolean))]
  };
}

/**
 * Casting it again ends the first weapon. chris-premades leaves the first standing and measures every later attack from
 * it, so only the newest stays, on the scene and in the effect's list. Returns the cast with that one token.
 */
async function _onlyNewest(effect, cast) {
  if (cast.tokens.length < 2) return cast;
  const last = cast.tokens.at(-1);
  await effect.update({ [`flags.${CPR}.summons`]: { ids: { [effect.name]: [last.token] }, scenes: { [effect.name]: [last.scene] } } }, { [OURS]: true });
  for (const { token, scene } of cast.tokens.slice(0, -1)) await (game.scenes.get(scene) ?? canvas.scene)?.tokens.get(token)?.delete();
  return { ...cast, tokens: [last] };
}

async function _armSpiritWeapon(effect, changes) {
  let cast = _spiritCast(effect, changes);
  if (!cast || !game.users?.activeGM?.isSelf) return 0;
  cast = await _onlyNewest(effect, cast);
  const item = cast.itemUuid ? await fromUuid(cast.itemUuid) : null;
  const swing = _spiritSwing(item);
  if (!swing) return 0;
  const n = _spiritNumbers(swing, cast.scaling);
  const data = _spiritWeaponData({ name: item.name, img: item.img, ...n, types: n.types.length ? n.types : ["force"], level: cast.level,
    description: `<p>${game.i18n.format("SPELLWRIGHT.Spirit.Note", { caster: item.actor?.name ?? "", level: Spellwright.ordinal?.(cast.level) ?? cast.level })}</p>` });
  let armed = 0;
  for (const { token, scene } of cast.tokens) {
    const actor = (game.scenes.get(scene) ?? canvas.scene)?.tokens.get(token)?.actor;
    if (!actor?.isToken) continue;   // never a world actor
    const old = _spiritStale(actor.items);
    if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
    await actor.createEmbeddedDocuments("Item", [data]);
    armed++;
  }
  await _holdSpiritWeapon(effect, cast, item, data);
  return armed;
}

/** Does the spell still run, with a weapon standing? chris-premades keeps the effect when someone deletes the token by hand. */
function _spiritStands(effectUuid) {
  const cast = _spiritCast(fromUuidSync(effectUuid));
  return !!cast?.tokens.some(({ token, scene }) => (game.scenes.get(scene) ?? canvas.scene)?.tokens.get(token));
}

/** The held copies on this actor that belong to `effectUuid`; with none given, those whose weapon is gone. Pure but for `alive`. */
function _spiritHeld(items, effectUuid = null, alive = _spiritStands) {
  return [...(items ?? [])].filter((i) => {
    const held = i.flags?.spellwright?.[HELD];
    return held && (effectUuid ? held.effect === effectUuid : !alive(held.effect));
  }).map((i) => i.id);
}

/** Put the attack in the hero's inventory for as long as the spell lasts. */
async function _holdSpiritWeapon(effect, cast, spell, data) {
  const actor = spell.actor;
  if (actor?.type !== "character") return;
  const old = actor.items.filter((i) => i.flags?.spellwright?.[HELD] && !going.has(i.id)).map((i) => i.id);
  if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
  const held = { ...data, system: { ...data.system, description: { value: `<p>${game.i18n.localize("SPELLWRIGHT.Spirit.Held")}</p>` } },
    flags: { spellwright: { [HELD]: { level: cast.level, effect: effect.uuid, item: cast.itemUuid } } } };
  await actor.createEmbeddedDocuments("Item", [held]);
  await _dropSpiritHeld(actor);   // the spell may have ended while this was being written
}

async function _dropSpiritHeld(actor, effectUuid = null) {
  if (!game.users?.activeGM?.isSelf || !actor) return;
  // Its token was deleted by hand: the spell is over, and an effect left behind would spoil the next cast's range.
  if (!effectUuid) for (const id of _spiritHeld(actor.items)) {
    const { effect } = actor.items.find((i) => i.id === id).flags.spellwright[HELD];
    if (!going.has(effect) && fromUuidSync(effect)) {
      going.add(effect);
      try { await fromUuidSync(effect).delete(); } finally { going.delete(effect); }
    }
  }
  const ids = _spiritHeld(actor?.items, effectUuid).filter((id) => !going.has(id));
  if (!ids.length) return;
  ids.forEach((id) => going.add(id));
  try { await actor.deleteEmbeddedDocuments("Item", ids); } finally { ids.forEach((id) => going.delete(id)); }
}

/** The held copy was pressed: play the spell's own follow-up instead. False stops the copy's own use; anything else is left alone. */
function _onHeldUse(activity, event) {
  const held = activity?.item?.flags?.spellwright?.[HELD];
  if (!held) return true;
  const swing = _spiritStands(held.effect) ? _spiritSwing(fromUuidSync(held.item)) : null;
  if (!swing) ui.notifications.warn(game.i18n.localize("SPELLWRIGHT.Spirit.Over"));
  else swing.use({ event }).catch((err) => console.error("Spellwright | the Spiritual Weapon's attack", err));
  return false;
}

Spellwright.spiritCast = _spiritCast;
Spellwright.spiritWeaponData = _spiritWeaponData;
Spellwright.spiritStale = _spiritStale;
Spellwright.spiritWritten = _written;
Spellwright.armSpiritWeapon = _armSpiritWeapon;
Spellwright.spiritHeld = _spiritHeld;
Spellwright.onSpiritHeldUse = _onHeldUse;
Spellwright.registerSpiritWeapon = () => {
  let queue = Promise.resolve();   // one at a time: a cast can write to its effect twice in a row
  Hooks.on("updateActiveEffect", (effect, changes, options) => {
    if (options?.[OURS] || !_spiritCast(effect, changes)) return;
    queue = queue.then(() => _armSpiritWeapon(effect, changes)).catch((err) => console.error("Spellwright | the summoned weapon's attack", err));
  });
  const drop = (actor, uuid) => _dropSpiritHeld(actor, uuid).catch((err) => console.error("Spellwright | clearing a Spiritual Weapon", err));
  Hooks.on("deleteActiveEffect", (effect) => {
    if (effect.flags?.[CPR]?.info?.identifier === "spiritualWeapon") drop(effect.target ?? effect.parent, effect.uuid);
  });
  const sweep = () => { for (const actor of game.actors) if (actor.type === "character") drop(actor); };
  Hooks.on("deleteToken", sweep);
  Hooks.once("ready", sweep);
  // Midi asks this before it looks at targets or range, which it would measure from the hero and not from the weapon.
  Hooks.on("midi-qol.preTargeting", ({ activity, config }) => _onHeldUse(activity, config?.event));
};

})();
