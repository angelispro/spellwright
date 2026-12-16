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
 * Only the summoned token is written to, never the world actor, and only by the
 * active GM. It is written when chris-premades stamps the cast on the caster's
 * effect (castData), which is after the token stands and the one moment the cast
 * level is known for certain.
 */
globalThis.Spellwright ??= {};

/* spellwright: scoped */
(() => {

const CPR = "chris-premades";
const FLAG = "spiritWeapon";

/** The summon's caster effect, just stamped with its cast: what was cast and which tokens stand. Null for anything else. Pure. */
function _spiritCast(effect, changes = null) {
  const f = effect?.flags?.[CPR];
  if (f?.info?.identifier !== "spiritualWeapon" || !f.castData) return null;
  if (changes && !changes.flags?.[CPR]?.castData) return null;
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

async function _armSpiritWeapon(effect, changes) {
  const cast = _spiritCast(effect, changes);
  if (!cast || !game.users?.activeGM?.isSelf) return 0;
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
  return armed;
}

Spellwright.spiritCast = _spiritCast;
Spellwright.spiritWeaponData = _spiritWeaponData;
Spellwright.spiritStale = _spiritStale;
Spellwright.spiritWritten = _written;
Spellwright.armSpiritWeapon = _armSpiritWeapon;
Spellwright.registerSpiritWeapon = () => {
  Hooks.on("updateActiveEffect", (effect, changes) => {
    _armSpiritWeapon(effect, changes).catch((err) => console.error("Spellwright | the summoned weapon's attack", err));
  });
};

})();
