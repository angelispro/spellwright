/**
 * spellwright | cast.js
 * Performs a cast at a chosen slot, and corrects the two things dnd5e 5.2.5
 * will not do for a spell it considers unscalable.
 *
 * Both hooks are registered ONCE at init and return immediately unless a
 * module-owned token says the roll in flight is ours. They are never added and
 * removed around a call: a cast that threw would leave a live hook behind that
 * silently halved an unrelated player's damage.
 *
 * There are TWO tokens, because the two hooks fire at different times.
 *
 *   _pending     lives only for the duration of one awaited activity.use().
 *                dnd5e.activityConsumption fires inside that window.
 *   _halveToken  outlives use(), because dnd5e.preRollDamageV2 fires when the
 *                player clicks Damage on the usage card, which is long after
 *                use() has resolved. It is a ONE-SHOT: the first matching
 *                damage roll consumes it, and the next performCast clears it,
 *                so a player who never rolls damage cannot carry a stale
 *                halving into a later, unrelated spell.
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


/** The cast this module currently has in flight, or null. */
/**
 * 0.19.2: the gain table's words (gains.js) told in the table's language: SPELLWRIGHT.GainWords.<word> when the loaded
 * translation has it, else the English word as written in the table.
 */
Spellwright.gainWord = (word) => {
  try {
    const key = `SPELLWRIGHT.GainWords.${word}`;
    return game.i18n?.has?.(key) ? game.i18n.localize(key) : word;
  } catch { return word; }
};
Spellwright.gainInAll = (word, total) => {
  try {
    if (game.i18n?.has?.("SPELLWRIGHT.GainInAll")) return game.i18n.format("SPELLWRIGHT.GainInAll", { word, total });
  } catch { /* the English below */ }
  return `${word}, ${total} in all`;
};

Spellwright._pending = null;

/** The one-shot half-damage token, or null. See the file header. */
Spellwright._halveToken = null;

/**
 * The system's own scaled damage formulas at a given scaling.
 * Never re-implements the arithmetic: getDamageConfig runs
 * damage.scaledFormula() internally (dnd5e.mjs:10311).
 * @param {object} activity
 * @param {number} scaling
 * @returns {string[]}
 */
function _scaledFormulas(activity, scaling) {
  if (!activity?.getDamageConfig) return [];
  const rollData = activity.getRollData ? activity.getRollData({ deterministic: true }) : {};
  const config = activity.getDamageConfig({ scaling: Number(scaling) || 0 }, { rollData });
  return (config?.rolls ?? []).flatMap((r) => r.parts ?? []);
}
Spellwright.scaledFormulas = _scaledFormulas;

/**
 * Does this activity's SOURCE target count scale with the slot level?
 *
 * `target.affects.count` is a FormulaField, and prepareData() OVERWRITES it in
 * place with its evaluated number (dnd5e.mjs:9457-9460), so a prepared activity
 * no longer holds the formula at all. `_inferredSource` is the frozen snapshot
 * Activity.prepareFinalData takes (dnd5e.mjs:10140) AFTER _setOverride has
 * merged the item's own target in - an activity with `target.override` false
 * carries no count of its own, and for spells that is the usual case
 * (dnd5e.mjs:10370-10380) - and BEFORE TargetField.prepareData evaluates it
 * (dnd5e.mjs:10174). That ordering makes it the only place the unevaluated
 * string still exists. `_source` is the fallback for an activity that has not
 * been through prepareFinalData, and holds the activity's own raw value.
 *
 * Deliberately narrow: this asks whether the count MENTIONS @scaling, not what
 * it evaluates to at each level. Per-level evaluation is not attempted.
 *
 * @param {object} activity
 * @returns {boolean}
 */
function _scalesTargetCount(activity) {
  const count = activity?._inferredSource?.target?.affects?.count
    ?? activity?._source?.target?.affects?.count
    ?? "";
  // @item.level is dnd5e's own idiom (its 2024 Bless is "2 + @item.level"):
  // the level in roll data rises with the slot. @scaling is the other spelling.
  return /@scaling|@item\.level/.test(String(count));
}
Spellwright.scalesTargetCount = _scalesTargetCount;

/**
 * The identity of one cast, for matching a later hook back to it.
 *
 * FOUR keys, and every one of them is load-bearing.
 *
 * `actorId` is the safety key: it is the only one that says WHOSE sheet may be
 * written. The other three say WHICH cast, because the hook that arrives is not
 * necessarily carrying the activity we called use() on:
 *
 *   activityId    the ordinary, non-delegated case.
 *   relativeUUID  a Cast activity (wand, staff) delegates to spell.use() on its
 *                 cached spell item (dnd5e.mjs:11374-11379), and that cached
 *                 item carries a `dnd5e.cachedFor` flag holding the Cast
 *                 activity's relativeUUID (dnd5e.mjs:11337 and 11419). The
 *                 delegated activity's own id never equals the Cast one's.
 *   itemId        a Forward activity delegates to a sibling activity on the
 *                 SAME item (dnd5e.mjs:22978-22980): a different id again, and
 *                 no cachedFor flag anywhere, so only the item matches.
 *
 * One shape, used by both hooks, so the two can never drift apart.
 *
 * @param {object} activity
 * @returns {object}
 */
function _castIdentity(activity) {
  return {
    activityId: activity?.id ?? null,
    itemId: activity?.item?.id ?? null,
    relativeUUID: activity?.relativeUUID ?? null,
    actorId: activity?.actor?.id ?? null
  };
}
Spellwright.castIdentity = _castIdentity;

/**
 * Is this activity the cast the token was taken from, or something it
 * delegated to? See _castIdentity for why it takes three keys to ask.
 *
 * Says nothing about the actor: callers that write to a sheet must check
 * `actorId` themselves.
 *
 * @param {object} token     a _castIdentity
 * @param {object} activity
 * @returns {boolean}
 */
function _identifiesCast(token, activity) {
  if (!token || !activity) return false;
  const item = activity.item ?? null;
  const cachedFor = item?.getFlag?.("dnd5e", "cachedFor") ?? item?.flags?.dnd5e?.cachedFor ?? null;
  return (!!token.activityId && activity.id === token.activityId)
    || (!!token.relativeUUID && cachedFor === token.relativeUUID)
    || (!!token.itemId && !!item?.id && item.id === token.itemId);
}
Spellwright.identifiesCast = _identifiesCast;

/**
 * The identity of the cast whose damage should be halved.
 * @param {object} activity
 * @returns {object}
 */
function _halveTokenFor(activity) {
  return _castIdentity(activity);
}
Spellwright.halveTokenFor = _halveTokenFor;

/**
 * Merge the slot deduction the system refused to make.
 * Fires for every consumption in the world; does nothing unless a cast of ours
 * is in flight AND this consumption belongs to it.
 *
 * READ THIS BEFORE CHANGING THE GUARD. It is deliberately NOT a plain
 * `activity.id === p.activityId` comparison, and tightening it back to one
 * silently breaks every item-linked upcast. A Cast activity (wand, staff)
 * delegates to spell.use() on its cached spell item, so this hook arrives
 * carrying the CACHED SPELL's activity, whose id never equals the Cast
 * activity's. Requiring plain identity meant an item-linked upcast spent no
 * slot at all: dnd5e skips its own spell-slot branch whenever `config.cause` is
 * set, which it is for every linked cast (dnd5e.mjs:7568 and 7613), and this
 * hook then declined to make up the difference. _identifiesCast recognises the
 * delegated forms as well as the direct one.
 *
 * Nor is it merely "a cast of ours is in flight", which is what it was. That
 * carried no actor, so any consumption arriving inside the awaited use() window
 * - a double click, a MidiQOL on-use macro, another module casting - deducted
 * OUR slot key from THAT activity's actor. dnd5e applies updates.actor to the
 * hook activity's own actor (dnd5e.mjs:7527), so the write landed on the wrong
 * character sheet. The actor check is what makes that impossible; keep it.
 *
 * @param {object} activity
 * @param {object} usageConfig
 * @param {object} messageConfig
 * @param {object} updates  mutable, merged into the actor update (dnd5e.mjs:7449)
 */
function _onConsumption(activity, usageConfig, messageConfig, updates) {
  const p = Spellwright._pending;
  if (!p || !p.spendSlot || !p.slotKey) return;
  // 0.19.4: a cast's token pays for ONE slot, once, and only for its own use. Found by a grader: after a cast that
  // hung, a later cast of the same spell that skipped the question (Shift, "Don't ask") was charged the old cast's slot.
  if (p.spent || p.ended) return;
  const mark = usageConfig?.spellwright?.castId;
  if (mark !== undefined && mark !== p.id) return;
  if (!Spellwright.castInFlight()) return;
  if ((activity?.actor?.id ?? null) !== (p.actorId ?? null)) return;
  if (!_identifiesCast(p, activity)) return;

  const path = `system.spells.${p.slotKey}.value`;
  updates.actor ??= {};
  // If the system already wrote this very slot, it decided to spend it after
  // all: leave its number alone rather than deducting a second time.
  if (path in updates.actor) return;

  // Read the slot NOW, not from the snapshot the console took: an awaited Epic
  // Roll can sit between the two, and writing a stale absolute number would
  // restore a slot that was spent during the wait. The snapshot survives only
  // as a last resort for the case where the live row cannot be read at all.
  const live = activity?.actor?.system?.spells?.[p.slotKey]?.value;
  const current = Number.isFinite(Number(live)) ? Number(live) : Number(p.slotValue) || 0;
  updates.actor[path] = Math.max(0, current - 1);
  p.spent = true;
}
Spellwright._onConsumption = _onConsumption;

/**
 * Halve every damage part of a forced cast that failed its Epic Roll.
 *
 * Fires for every damage roll in the world and does nothing at all unless a
 * halve token is armed. The token is consumed here, so exactly one damage roll
 * is ever halved per forced cast.
 *
 * @param {object} config  the roll config; config.subject is the activity
 *                         (dnd5e.mjs:7987)
 */
function _onDamage(config) {
  const t = Spellwright._halveToken;
  if (!t) return;
  const subject = config?.subject;
  if (!subject) return;
  if (!_identifiesCast(t, subject)) return;

  Spellwright._halveToken = null;
  for (const roll of config.rolls ?? []) {
    roll.parts = (roll.parts ?? []).map((f) => Spellwright.halveFormula(f));
  }
}
Spellwright._onDamage = _onDamage;

/**
 * Is this an activity chris-premades fires itself, rather than one a player
 * chooses? Uses CPR's own rule (its isHidden): midi-qol's automationOnly, or an
 * identifier listed in the item's flags.chris-premades.hiddenActivities, mapped
 * to an id through flags.chris-premades.activityIdentifiers.
 *
 * CPR's Magic Missile fires its "Bolt" activity once per dart through the full
 * activity.use() pipeline, each carrying the upcast slot. Without this check
 * Spellwright treated every dart as a fresh upcast: the console listed the
 * spell three times, and the chat announced the gain once per dart.
 *
 * The hidden list alone is not enough. CPR takes an activity OFF it while the
 * spell's effect lasts: a summoned Spiritual Weapon unhides "Spiritual Weapon:
 * Attack" and favourites it, so the caster can swing (CPR effects.js
 * unhideActivities). That swing is still CPR's: its preTargeting macro pins the
 * ORIGINAL cast level onto it so the damage scales from that. Listed in the
 * console, it could be "cast" at a fresh slot, spending one on a swing. So an
 * activity CPR names that spends no slot, on a spell whose own cast does, is a
 * follow-up and never a cast of its own, hidden or not.
 *
 * @param {object} activity
 * @returns {boolean}
 */
function _isInternalActivity(activity) {
  if (activity?.midiProperties?.automationOnly === true) return true;
  // CPR 2 (Foundry 14) hides them through CAT: flags.cat.hidden on the activity itself.
  if (activity?.flags?.cat?.hidden === true) return true;
  const f = activity?.item?.flags?.["chris-premades"];
  const ids = f?.activityIdentifiers ?? {};
  const hidden = f?.hiddenActivities;
  if (Array.isArray(hidden) && hidden.some((ident) => ids[ident] === activity.id)) return true;
  return _isCprFollowUp(activity, ids);
}

/** A CPR-named activity that spends no slot, beside one that does: CPR's follow-up. */
function _isCprFollowUp(activity, ids) {
  const item = activity?.item;
  if (!_isCprManaged(item) || item.type !== "spell") return false;
  if (activity.consumption?.spellSlot !== false) return false;
  // CPR 1 names its activities in flags.chris-premades.activityIdentifiers; CPR 2 on the activity's own identifier.
  const named = Object.values(ids).includes(activity.id) || (!!item.flags?.cat?.automation?.source && !!activity.identifier);
  if (!named) return false;
  const acts = item.system?.activities;
  const list = acts?.contents ?? (Array.isArray(acts) ? acts : Object.values(acts ?? {}));
  return list.some((a) => a !== activity && a?.id !== activity.id && a?.consumption?.spellSlot === true);
}
Spellwright.isInternalActivity = _isInternalActivity;

/** Does chris-premades automate this item? It then owns the item's scaling. */
function _isCprManaged(item) {
  // CPR 1 stamps flags.chris-premades.info; CPR 2 (through CAT) flags.cat.automation.
  return !!item?.flags?.["chris-premades"]?.info?.identifier || !!item?.flags?.cat?.automation?.source;
}
Spellwright.isCprManaged = _isCprManaged;

/** Item uuid -> time of the last announcement, so one cast says it once. */
Spellwright._announced = new Map();
const ANNOUNCE_WINDOW_MS = 4000;

/**
 * What a spell bought at this slot, in words, when dnd5e itself does not show
 * it as bigger dice: "+2 targets", "concentration up to 8 hours". Null when
 * there is nothing to say, so callers never post an empty line.
 * @param {object} activity
 * @param {number} slotLevel
 * @returns {string|null}
 */
function _gainText(activity, slotLevel) {
  const item = activity?.item;
  if (item?.type !== "spell" || typeof Spellwright.gainAtSlot !== "function") return null;
  if (_isInternalActivity(activity)) return null;
  const base = Number(item.system?.level) || 0;
  if (base < 1 || !(slotLevel > base)) return null;
  const gain = Spellwright.gainAtSlot(item.name, base, slotLevel,
    { rules: item.system?.source?.rules ?? "", identifier: item.system?.identifier, ordinal: Spellwright.ordinal });
  if (!gain) return null;
  // If dnd5e computed bigger dice, the card already shows the gain.
  const delta = slotLevel - base;
  if (Spellwright.formulasDiffer(_scaledFormulas(activity, 0), _scaledFormulas(activity, delta))) return null;
  return gain;
}
Spellwright.gainText = _gainText;

/** One announcement per cast, whichever route got there first. */
function _claimAnnouncement(item) {
  const key = item?.uuid ?? item?.id ?? item?.name;
  const now = Date.now();
  if (now - (Spellwright._announced.get(key) ?? 0) < ANNOUNCE_WINDOW_MS) return false;
  Spellwright._announced.set(key, now);
  return true;
}

/**
 * Put what the upcast bought on dnd5e's own spell card, rather than posting a
 * second chat message beside it.
 *
 * dnd5e renders the card's content BEFORE this hook (dnd5e.mjs:7917-7934), so
 * appending to messageConfig.data.content lands on the card the table sees.
 * The cast level is the base plus the scaling dnd5e stored on the message
 * (dnd5e.mjs:7642) or on the scaled item clone.
 *
 * @param {object} activity  the scaled clone dnd5e is using
 * @param {object} messageConfig
 */
function _onPreCreateUsage(activity, messageConfig) {
  try {
    if (Spellwright.safeSettings().announceGains !== true) return;
    if (!messageConfig?.data || messageConfig.create === false) return;
    const item = activity?.item;
    const base = Number(item?.system?.level) || 0;
    // dnd5e 6 keeps the scaling on the card's system data; 5.x on its flags.
    const scaling = Number(messageConfig.data.system?.scaling
      ?? messageConfig.data.flags?.dnd5e?.scaling
      ?? item?.flags?.dnd5e?.scaling ?? 0) || 0;
    const slotLevel = base + scaling;
    const gain = _gainText(activity, slotLevel);
    if (!gain || !_claimAnnouncement(item)) return;
    const line = game.i18n.format("SPELLWRIGHT.Gain.Inline", { ordinal: Spellwright.ordinal(slotLevel), gain });
    // dnd5e 5.x renders the card into content before this hook, so the line
    // is appended there. dnd5e 6 draws a usage card from its system data and
    // shows content INSTEAD of the card when any is set, so there the line
    // rides on a flag and _placeGainLine adds it when the card renders.
    if (String(messageConfig.data.content ?? "").trim()) {
      messageConfig.data.content = `${messageConfig.data.content}<div class="spellwright-gain">${line}</div>`;
    } else {
      const flags = (messageConfig.data.flags ??= {});
      (flags.spellwright ??= {}).gain = line;
    }
  } catch (err) {
    console.error("Spellwright | could not add the upcast gain to the card", err);
  }
}
Spellwright._onPreCreateUsage = _onPreCreateUsage;

/**
 * dnd5e 6: put the gain line carried on flags.spellwright.gain at the foot of
 * the rendered usage card (once). motion.js calls this first, so the line then
 * inks in like the 5.x one.
 * @param {ChatMessage} message
 * @param {HTMLElement} root  the rendered message
 */
function _placeGainLine(message, root) {
  const line = message?.flags?.spellwright?.gain;
  if (!line || !root?.querySelector || root.querySelector(".spellwright-gain")) return;
  const host = root.querySelector(".message-content") ?? root;
  const doc = host.ownerDocument ?? globalThis.document;
  if (!doc?.createElement) return;
  const div = doc.createElement("div");
  div.className = "spellwright-gain";
  div.innerHTML = line;
  host.appendChild(div);
}
Spellwright.placeGainLine = _placeGainLine;

/** The seal mark and accent of Spellwright's cards in the combat modules' family frame. */
const CARD_MARK = "✦";
const CARD_ACCENT = "#5b3f7a";

/**
 * The card header: the combat kit's family header (wax seal, the spell's name
 * in small caps, the module's name on the right), or the same markup drawn
 * here when the kit is missing. Pure.
 * @param {string} title  plain text
 * @returns {string} HTML
 */
function _cardHead(title) {
  const kit = globalThis.CombatKit;
  if (typeof kit?.head === "function") return kit.head({ title, mark: CARD_MARK, module: "Spellwright" });
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<div class="ck-head"><span class="ck-seal" aria-hidden="true">${esc(CARD_MARK)}</span>`
    + `<span class="ck-title">${esc(title)}</span><span class="ck-mod">Spellwright</span></div>`;
}
Spellwright.cardHead = _cardHead;

/**
 * Spellwright's own small card, in the family frame: the accent rule on top,
 * the header, a pen line under it, then one row saying what the slot bought.
 * motion.js unrolls it when it is new and draws the pen. Pure.
 * @param {string} spellName  plain text
 * @param {string} row        HTML (the localised gain line)
 * @returns {string} HTML
 */
function _gainCardHtml(spellName, row) {
  const accent = globalThis.CombatKit?.ACCENT?.spellwright ?? CARD_ACCENT;
  return `<div class="spellwright-card ck-card" style="--ck-acc:${accent}">`
    + _cardHead(spellName)
    + `<i class="sw-pen" aria-hidden="true"></i>`
    + `<p class="sw-card-row">${row}</p></div>`;
}
Spellwright.gainCardHtml = _gainCardHtml;

/**
 * The fallback: a short chat line, for a cast whose usage card was never made
 * (messageConfig.create false) or that another module rendered itself. Once
 * the gain is on the card, the claim above makes this stand aside.
 *
 * Fires on dnd5e.postUseActivity (dnd5e.mjs:7401), so it covers every route to
 * a cast, not only the console.
 *
 * @param {object} activity
 * @param {object} usageConfig
 */
function _onPostUse(activity, usageConfig) {
  try {
    if (Spellwright.safeSettings().announceGains !== true) return;
    const item = activity?.item;
    const base = Number(item?.system?.level) || 0;
    const slotKey = usageConfig?.spell?.slot;
    const slotLevel = Number(activity?.actor?.system?.spells?.[slotKey]?.level)
      || base + (Number(usageConfig?.scaling) || 0);
    const gain = _gainText(activity, slotLevel);
    if (!gain) return;
    const CM = globalThis.ChatMessage;
    if (!CM?.create) return;
    // Belt and braces for automation modules other than CPR that fire a spell's
    // own activities more than once per cast: one line per cast, whatever happens.
    if (!_claimAnnouncement(item)) return;
    const row = game.i18n.format("SPELLWRIGHT.Gain.Inline", { ordinal: Spellwright.ordinal(slotLevel), gain });
    CM.create({
      speaker: CM.getSpeaker ? CM.getSpeaker({ actor: activity.actor }) : undefined,
      content: _gainCardHtml(item.name, row)
    });
  } catch (err) {
    console.error("Spellwright | could not announce the upcast gain", err);
  }
}
Spellwright._onPostUse = _onPostUse;

/**
 * Flame Strike (2014): "+1d6 to fire OR radiant, your choice".
 *
 * The repair leaves the extra dice on radiant, because data cannot ask. This
 * asks. The question opens after the cast and the answer is remembered until
 * that spell's next damage roll, where choosing fire swaps the two parts (both
 * are 4d6 at base, so a swap moves exactly the extra dice).
 *
 * The damage hook is synchronous and cannot wait for a dialog, so a damage roll
 * made before the question is answered keeps the default, radiant. That is the
 * case when another module rolls damage automatically.
 */
Spellwright._flameChoice = new Map();
const FLAME_CHOICE_TTL_MS = 120000;

function _flameKey(activity) { return activity?.item?.uuid ?? activity?.item?.id ?? null; }

function _onPostUseFlame(activity, usageConfig) {
  try {
    const item = activity?.item;
    if (item?.type !== "spell") return;
    if (item.name !== "Flame Strike" && item.system?.identifier !== "flame-strike") return;
    if (_isInternalActivity(activity)) return;
    if (item.system?.source?.rules === "2024") return;       // 2024 scales both types
    if (!(Number(usageConfig?.scaling) > 0)) return;
    const D2 = globalThis.foundry?.applications?.api?.DialogV2;
    const key = _flameKey(activity);
    if (!D2?.wait || !key) return;
    // A new cast starts clean. If midi-qol rolled the last cast's damage before
    // its question was answered, that answer must not land on this cast.
    Spellwright._flameChoice.delete(key);
    D2.wait({
      window: { title: game.i18n.localize("SPELLWRIGHT.Flame.Title") },
      content: `<p>${game.i18n.localize("SPELLWRIGHT.Flame.Question")}</p>`,
      buttons: [
        { action: "radiant", label: game.i18n.localize("SPELLWRIGHT.Flame.Radiant"), default: true },
        { action: "fire", label: game.i18n.localize("SPELLWRIGHT.Flame.Fire") }
      ],
      rejectClose: false
    }).then((choice) => { if (choice === "fire") Spellwright._flameChoice.set(key, { choice: "fire", at: Date.now() }); })
      .catch(() => {});
  } catch (err) {
    console.error("Spellwright | could not ask the Flame Strike question", err);
  }
}
Spellwright._onPostUseFlame = _onPostUseFlame;

function _onFlameDamage(config) {
  try {
    const key = _flameKey(config?.subject);
    const held = key ? Spellwright._flameChoice.get(key) : null;
    if (!held) return;
    Spellwright._flameChoice.delete(key);
    // Only the damage roll that follows the cast it was asked for. An answer
    // older than this belongs to a cast whose damage was already rolled.
    if (held.choice !== "fire" || Date.now() - held.at > FLAME_CHOICE_TTL_MS) return;
    const rolls = config.rolls ?? [];
    const fire = rolls.find((r) => r?.options?.type === "fire");
    const radiant = rolls.find((r) => r?.options?.type === "radiant");
    if (!fire || !radiant) return;
    [fire.parts, radiant.parts] = [radiant.parts, fire.parts];
  } catch (err) {
    console.error("Spellwright | could not apply the Flame Strike choice", err);
  }
}
Spellwright._onFlameDamage = _onFlameDamage;

/**
 * The GM's repair window: every character with spells to correct, previewed
 * before anything is written, with undo alongside. Reached from Configure
 * Settings. Every write stores the old value on the item first.
 */
let _repairOpen = false;
async function _openRepairDialog() {
  // One repair window at a time. Two open at once (the menu pressed twice, or
  // pressed again while a long Apply is still writing) could both write.
  if (_repairOpen) return void ui.notifications.info(game.i18n.localize("SPELLWRIGHT.Repair.Busy"));
  _repairOpen = true;
  try {
    return await _runRepairDialog();
  } catch (err) {
    console.error("Spellwright | the repair window failed", err);
    ui.notifications.error(game.i18n.localize("SPELLWRIGHT.Repair.Failed"));
    return null;
  } finally {
    _repairOpen = false;
  }
}

async function _runRepairDialog() {
  const D2 = foundry.applications.api.DialogV2;
  const loc = (k, d) => (d ? game.i18n.format(k, d) : game.i18n.localize(k));
  const actors = game.actors.filter((a) => a.type === "character");
  const pending = [];
  const unread = [];
  let undoable = 0;
  for (const actor of actors) {
    // One character that cannot be read never hides the others.
    try {
      const report = await _repairSpells(actor, { dryRun: true });
      if (report.length) pending.push({ actor, report });
      if (actor.items.some(_hasSpellwrightRepair)) undoable++;
    } catch (err) {
      console.error(`Spellwright | could not check ${actor.name}`, err);
      unread.push(actor.name);
    }
  }
  const esc = foundry.utils.escapeHTML ?? ((s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`));
  const list = pending.map(({ actor, report }) =>
    `<li><b>${esc(actor.name)}</b><ul>${report.map((r) => `<li>${esc(r.spell)}: ${esc(r.rule)}</li>`).join("")}</ul></li>`).join("");
  const skipped = unread.length ? `<p class="sw-repair-note">${esc(loc("SPELLWRIGHT.Repair.Unread", { names: unread.join(", ") }))}</p>` : "";
  const choice = await D2.wait({
    window: { title: loc("SPELLWRIGHT.Repair.Title") },
    classes: ["spellwright-repair"],
    position: { width: 480 },
    content: (pending.length
      ? `<p>${loc("SPELLWRIGHT.Repair.Intro")}</p><ul class="sw-repair-list">${list}</ul>`
      : `<p>${loc("SPELLWRIGHT.Repair.Nothing")}</p>`) + skipped,
    // Close is the default: Enter never writes to every character in the world.
    buttons: [
      ...(pending.length ? [{ action: "apply", label: loc("SPELLWRIGHT.Repair.Apply"), icon: "fa-solid fa-wrench" }] : []),
      ...(undoable ? [{ action: "undo", label: loc("SPELLWRIGHT.Repair.Undo"), icon: "fa-solid fa-rotate-left" }] : []),
      { action: "cancel", label: loc("SPELLWRIGHT.Repair.Close"), default: true }
    ],
    rejectClose: false
  });
  // One character's item that cannot be written never stops the others; it is named afterwards.
  const lost = [];
  if (choice === "apply") {
    let n = 0;
    for (const { actor } of pending) {
      try {
        for (const entry of await _repairSpells(actor)) {
          if (entry.written) n++;
          else lost.push(`${actor.name}: ${entry.spell}`);
        }
      } catch (err) {
        console.error(`Spellwright | could not correct ${actor.name}`, err);
        lost.push(actor.name);
      }
    }
    ui.notifications.info(loc("SPELLWRIGHT.Repair.Done", { count: n }));
  } else if (choice === "undo") {
    let n = 0;
    for (const actor of actors) {
      const failed = [];
      try {
        n += (await _undoRepairs(actor, { failed })).length;
        lost.push(...failed.map((spell) => `${actor.name}: ${spell}`));
      } catch (err) {
        console.error(`Spellwright | could not undo ${actor.name}`, err);
        lost.push(actor.name);
      }
    }
    ui.notifications.info(loc("SPELLWRIGHT.Repair.Undone", { count: n }));
  }
  if (lost.length) ui.notifications.warn(loc("SPELLWRIGHT.Repair.NotWritten", { count: lost.length, spells: lost.join(", ") }));
  return choice;
}
Spellwright.openRepairDialog = _openRepairDialog;

/**
 * How many CPR-managed spells still carry a correction an earlier version made.
 * Those are the ones that roll extra dice per dart, so the GM is told at load.
 * @returns {number}
 */
function _countCprConflicts() {
  let n = 0;
  for (const actor of globalThis.game?.actors ?? []) {
    for (const item of actor.items ?? []) {
      if (item.type === "spell" && _isCprManaged(item) && _hasSpellwrightRepair(item)) n++;
    }
  }
  return n;
}
Spellwright.countCprConflicts = _countCprConflicts;

function _registerCastHooks() {
  Hooks.on("dnd5e.preCreateUsageMessage", _onPreCreateUsage);
  Hooks.on("dnd5e.postUseActivity", _onPostUse);
  Hooks.on("dnd5e.postUseActivity", _onPostUseFlame);
  Hooks.on("dnd5e.preRollDamageV2", _onFlameDamage);
  Hooks.on("dnd5e.activityConsumption", _onConsumption);
  Hooks.on("dnd5e.preRollDamageV2", _onDamage);
  // 0.19.4: every way a cast can end without use() settling ends its token at once (see _endCast).
  Hooks.on("dnd5e.createActivityTemplate", _watchTemplates);
  Hooks.on("midi-qol.preAbort", _onWorkflowAbort);
}

/**
 * 0.19.4: end the cast this token belongs to. Never reused: an ended token pays for no slot and holds no question back,
 * and it is cleared only if it is still the current one, so a newer cast is never touched.
 */
function _endCast(pending) {
  if (!pending || typeof pending !== "object") return;
  pending.ended = true;
  if (Spellwright._pending === pending) Spellwright._pending = null;
}
Spellwright.endCast = _endCast;

/** The token in flight when this activity (on its own actor) is that cast or one it delegated to; else null. */
function _pendingFor(activity) {
  const p = Spellwright._pending;
  if (!p || p.ended || !activity) return null;
  if ((activity.actor?.id ?? null) !== (p.actorId ?? null)) return null;
  return _identifiesCast(p, activity) ? p : null;
}

/**
 * dnd5e.createActivityTemplate: the area of a cast of ours is about to be placed. A right-click there cancels the area,
 * and with midi-qol the cast's use() then never settles (found live in 0.19.3). So the cancel ends the cast's token.
 * The cancel is watched on these template objects only (dnd5e binds _onCancelPlacement when the preview starts, after
 * this hook), so nothing global is wrapped.
 */
function _watchTemplates(activity, templates) {
  try {
    const p = _pendingFor(activity);
    if (!p) return;
    for (const t of templates ?? []) {
      if (!t || typeof t._onCancelPlacement !== "function" || t._swWatched) continue;
      const cancel = t._onCancelPlacement;
      t._swWatched = true;
      t._onCancelPlacement = async function (...args) {
        try { return await cancel.apply(this, args); } finally { _endCast(p); }
      };
    }
  } catch (err) {
    console.warn("Spellwright | could not watch the area's cancel", err);
  }
}
Spellwright.watchTemplates = _watchTemplates;

/** midi-qol.preAbort: midi-qol gave up on a workflow. If it is our cast, its token ends. */
function _onWorkflowAbort(workflow) {
  try {
    const p = _pendingFor(workflow?.activity);
    if (p) _endCast(p);
  } catch (err) {
    console.warn("Spellwright | could not read the aborted workflow", err);
  }
}
Spellwright.onWorkflowAbort = _onWorkflowAbort;
Spellwright.registerCastHooks = _registerCastHooks;

/**
 * Run one cast under the module's token discipline.
 *
 * EVERY cast the module starts goes through here, including "cast at base",
 * so that the preUseActivity hook can recognise it and stand aside. A base
 * cast that did not set a token re-entered the hook, whose predicate was still
 * true, and reopened the console: the spell could never be cast at base at all.
 *
 * @param {object} pending    the token _onConsumption reads
 * @param {object} activity
 * @param {Function} run      performs the actual activity.use()
 * @returns {Promise<*>}
 */
async function _withPending(pending, activity, run) {
  // A halve token whose damage was never rolled must not survive into the next
  // cast: the player would otherwise carry the halving into an unrelated spell.
  Spellwright._halveToken = null;
  // 0.19.3: when it started, so a cast whose use() never settles (a template the player never placed) stops counting
  // as in flight after a while (Spellwright.castInFlight).
  if (pending && typeof pending === "object") {
    pending.at = Date.now();
    // 0.19.4: each cast has its own id, carried in its use() so _onConsumption pays only for that use.
    pending.id ??= ++_castSeq;
  }
  // A cast still holding the token when a new one starts is over: it can never pay for a slot later.
  if (Spellwright._pending && Spellwright._pending !== pending) Spellwright._pending.ended = true;
  Spellwright._pending = pending;
  if (pending.halve) Spellwright._halveToken = _halveTokenFor(activity);
  try {
    return await run();
  } catch (err) {
    Spellwright._halveToken = null;
    throw err;
  } finally {
    // Only this cast's own token: a newer cast may have started while this one hung.
    _endCast(pending);
  }
}
let _castSeq = 0;

/**
 * 0.19.3: is a cast this module started still under way? Found live: with midi-qol, a cast whose area the player never
 * placed (a right-click on the cone) never finished its use(), so the token stayed and every later cast that session
 * went off at base with no question. A token older than PENDING_STALE_MS no longer counts. A token with no start time
 * (set by hand) still does.
 */
const PENDING_STALE_MS = 120000;
Spellwright.PENDING_STALE_MS = PENDING_STALE_MS;
/**
 * 0.19.4: the cast's own end (finished, threw, area cancelled, midi-qol aborted) now ends its token at once; the two
 * minutes are only a last net for an end nobody reports. Given an activity, only a cast by that same actor counts:
 * another character's spell is asked about even while this one runs.
 */
Spellwright.castInFlight = (now = Date.now(), activity = null) => {
  const p = Spellwright._pending;
  if (!p || p.ended) return false;
  const actorId = activity?.actor?.id;
  if (actorId && p.actorId && actorId !== p.actorId) return false;
  const at = Number(p.at);
  return !Number.isFinite(at) || at <= 0 || now - at < PENDING_STALE_MS;
};

/**
 * Cast an activity at a chosen slot.
 *
 * The system is handed the slot and the scaling, then owns everything else:
 * damage, templates, concentration, the chat card, and the slot spend wherever
 * it is willing to make it.
 *
 * @param {object} opts
 * @param {object} opts.activity
 * @param {string} opts.slotKey     e.g. "spell5" or "pact"
 * @param {number} opts.slotLevel
 * @param {number} opts.spellLevel  the spell's base level
 * @param {boolean} [opts.halve]    the Epic Roll was failed
 * @param {boolean} [opts.spendSlot] deduct the slot ourselves
 * @param {number} [opts.slotValue] the slot's value as last seen, a fallback
 *                                  only; _onConsumption reads it live
 * @returns {Promise<*>}
 */
function _performCast({ activity, slotKey, slotLevel, spellLevel, halve = false,
                        spendSlot = false, slotValue = 0 }) {
  const pending = { ..._castIdentity(activity), slotKey, halve, spendSlot, slotValue };
  pending.id = ++_castSeq;
  return _withPending(pending, activity, () => activity.use(
    { spell: { slot: slotKey }, scaling: Spellwright.scalingDelta(slotLevel, spellLevel), spellwright: { castId: pending.id } },
    { configure: false }
  ));
}
Spellwright.performCast = _performCast;

/**
 * Cast at the spell's own base level: exactly what declining the prompt means.
 *
 * `configure: true` hands the player back to dnd5e's own dialog where dnd5e has
 * one. The token carries spendSlot false and halve false, so neither of this
 * module's hooks touches the cast; it exists purely so the preUseActivity guard
 * knows this cast is ours and lets it through.
 *
 * When the prompt came from a skipped dialog (midi-qol's auto consume), the
 * player has already answered dnd5e's question here, so `configure` is false
 * and the cast goes straight through at base, as midi-qol intended.
 *
 * @param {object} opts
 * @param {object} opts.activity
 * @param {boolean} [opts.configure=true]
 * @returns {Promise<*>}
 */
function _performBaseCast({ activity, configure = true }) {
  const pending = { ..._castIdentity(activity), slotKey: null, halve: false, spendSlot: false, slotValue: 0 };
  return _withPending(pending, activity, () => activity.use({}, { configure }));
}
Spellwright.performBaseCast = _performBaseCast;

/**
 * Adjudicate forcing an item past the level its own activity allows.
 *
 * Epic Rolls 5e resolves { canceled, results, success }
 * (epic-rolls-5e/scripts/app/EpicRoll.js:493). With the module absent the
 * attempt is refused rather than silently allowed: the GM's rule requires a
 * roll, and a missing roll is not a passed roll. The roll is named by Epic
 * Rolls' own top-level `type` ("skill.arc", "check.wis"); a roll asked for
 * without one never draws and its request never settles.
 *
 * @param {Actor} actor
 * @param {object} entry     { name, itemName }
 * @param {object} settings  { itemForceDC, itemForceRollKey }
 * @returns {Promise<{proceed: boolean, halve: boolean}>}
 */
async function _resolveForce(actor, entry, settings) {
  if (!Spellwright.epicRollsActive() || !ui.EpicRolls5e?.requestRoll) {
    ui.notifications.warn(game.i18n.localize("SPELLWRIGHT.Error.NoEpicRolls"));
    return { proceed: false, halve: false };
  }
  // Arcana is dnd5e's "arc" skill; "spellcasting" is a check of the caster's own ability.
  const type = settings.itemForceRollKey === "spellcasting"
    ? `check.${actor.system?.attributes?.spellcasting || "int"}`
    : "skill.arc";
  const response = await ui.EpicRolls5e.requestRoll({
    actors: [actor.uuid],
    contestants: [],
    type,
    options: {
      DC: settings.itemForceDC,
      title: game.i18n.localize("SPELLWRIGHT.Force.Title"),
      flavor: game.i18n.format("SPELLWRIGHT.Force.Flavor", { item: entry.itemName })
    }
  });
  // Epic Rolls 7 answers a request it refuses (no GM online, bad roll key)
  // with { error } and no `canceled`: a roll that never happened, not a fail.
  if (!response || response.canceled || response.error) return { proceed: false, halve: false };
  const halve = response.success !== true;
  ui.notifications.info(
    game.i18n.format(halve ? "SPELLWRIGHT.Force.Failed" : "SPELLWRIGHT.Force.Succeeded",
      { item: entry.itemName, spell: entry.name })
  );
  return { proceed: true, halve };
}
Spellwright.resolveForce = _resolveForce;

/** An activity's rollable parts: a heal activity keeps its one part in `healing`. */
function _partsOf(activity) {
  if (activity?.type === "heal") return activity.healing ? [activity.healing] : [];
  return activity?.damage?.parts ?? [];
}

/**
 * Apply the SRD scaling corrections to one actor's spells.
 *
 * Writes to the actor's own spell items rather than patching rolls, so dnd5e
 * does the scaling natively and midi-qol, chris-premades and the chat card all
 * see the corrected numbers. A roll-time patch would be invisible to them.
 *
 * The previous scaling of every part it touches is stored on the item under
 * flags.spellwright.originalScaling, so a repair can be undone.
 *
 * @param {Actor} actor
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun]  report what would change, write nothing
 * @returns {Promise<object[]>} one entry per spell touched
 */
/** Whether `read` holds everything in `written`; keys the data model added on its own are ignored. */
function _holds(read, written) {
  if (written === null || typeof written !== "object") return read === written;
  if (read === null || typeof read !== "object" || Array.isArray(read) !== Array.isArray(written)) return false;
  if (Array.isArray(written) && read.length !== written.length) return false;
  return Object.keys(written).every((k) => _holds(read[k], written[k]));
}

/**
 * Write one item's correction and answer whether it is now stored; never
 * throws. Foundry stores an update on the server and in the item's source
 * before it re-initialises the actor, and an actor holding an item its own
 * data model rejects (a Cast activity linked to a feature rather than a
 * spell, as on the Raiders world's Hel's Quiver) throws there, after the
 * write landed. So a throw is checked against the item's data instead of
 * being taken as a failure, and one bad item never stops the run. The check
 * reads a copy taken before the write: Foundry rewrites the object it is
 * handed, expanding the dotted keys in place and adding its own.
 * @param {Item} item
 * @param {object} update  dotted paths, Foundry's "-=" deletions included
 * @param {Actor} [actor]  named in the console note
 * @returns {Promise<boolean>}
 */
async function _write(item, update, actor) {
  const sent = foundry.utils.deepClone(update);
  try {
    await item.update(update);
    return true;
  } catch (err) {
    const data = item.toObject();
    const at = (path) => path.split(".").reduce((o, k) => o?.[k], data);
    const landed = Object.entries(sent).every(([path, value]) => {
      const keys = path.split(".");
      const last = keys.pop();
      if (last.startsWith("-=")) return at([...keys, last.slice(2)].join(".")) === undefined;
      return _holds(at(path), value);
    });
    console.warn(`Spellwright | writing ${item.name} on ${actor?.name ?? "an actor"} `
      + (landed ? "landed, but Foundry then failed to re-read the actor:" : "did not land:"), err);
    return landed;
  }
}

async function _repairSpells(actor, { dryRun = false } = {}) {
  // repairs.js is a manifest entry, and Foundry caches manifests until the
  // server restarts. A client still holding the old manifest has this function
  // but not the table it needs, so say that plainly rather than throw a
  // TypeError from inside the loop.
  if (typeof Spellwright.repairPlan !== "function") {
    ui.notifications.error(game.i18n.localize("SPELLWRIGHT.Error.RepairsUnavailable"));
    return [];
  }
  const report = [];
  for (const item of actor?.items ?? []) {
    if (item.type !== "spell") continue;
    // chris-premades owns the scaling of every item it automates. Its Magic
    // Missile and Scorching Ray already scale by COUNT, rolling one Bolt
    // activity per dart, so a scaling formula on that Bolt made every dart roll
    // the extra darts' dice too. Never correct a CPR item, and put back any
    // correction an earlier version of this module made to one.
    if (_isCprManaged(item)) {
      if (_hasSpellwrightRepair(item)) {
        const entry = { spell: item.name, changes: 1, restore: true,
          rule: game.i18n.localize("SPELLWRIGHT.Repair.CprRestore") };
        report.push(entry);
        if (!dryRun) entry.written = await _undoItem(item, actor);
      }
      continue;
    }
    // Every correction here restores a 2014 rule. The 2024 spells of the same
    // names scale differently, and dnd5e's 2024 data already scales its counts.
    if (item.system?.source?.rules === "2024") continue;
    const source = item.toObject();
    const activities = Object.values(source.system?.activities ?? {});
    const keys = [...Spellwright.repairableSpells?.() ?? [], ...(Spellwright.TARGET_SCALERS ?? [])];
    const canon = Spellwright.canonicalSpellName?.(item.name, source.system?.identifier, keys) ?? item.name;
    const plan = Spellwright.repairPlan(canon, activities.map((a) => ({
      type: a.type, parts: _partsOf(a)
    })));
    const oldCount = source.system?.target?.affects?.count;
    const newCount = Spellwright.targetCountPlan?.(canon, oldCount, source.system?.level) ?? null;
    if (!plan.length && !newCount) continue;

    const before = [];
    const update = {};
    if (newCount) {
      update["system.target.affects.count"] = newCount;
      if (item.getFlag("spellwright", "originalTargetCount") === undefined) {
        update["flags.spellwright.originalTargetCount"] = String(oldCount);
      }
    }
    // One parts array per activity, so two corrections to the same activity
    // both land instead of the second overwriting the first.
    const edited = new Map();
    for (const step of plan) {
      const activity = activities[step.activityIndex];
      if (activity.type === "heal") {
        before.push({ activityId: activity._id, partIndex: 0, field: "healing",
          scaling: foundry.utils.deepClone(activity.healing?.scaling ?? {}) });
        update[`system.activities.${activity._id}.healing.scaling`] = step.scaling;
        continue;
      }
      if (!edited.has(activity._id)) edited.set(activity._id, foundry.utils.deepClone(activity.damage.parts));
      const parts = edited.get(activity._id);
      before.push({ activityId: activity._id, partIndex: step.partIndex,
        scaling: foundry.utils.deepClone(parts[step.partIndex].scaling ?? {}) });
      parts[step.partIndex].scaling = step.scaling;
      update[`system.activities.${activity._id}.damage.parts`] = parts;
    }
    const entry = { spell: item.name, changes: plan.length + (newCount ? 1 : 0),
      rule: plan[0]?.rule ?? "+1 target per slot above its own level" };
    report.push(entry);
    if (dryRun) continue;
    if (plan.length && !item.getFlag("spellwright", "originalScaling")) {
      update["flags.spellwright.originalScaling"] = before;
    }
    entry.written = await _write(item, update, actor);
  }
  return report;
}
Spellwright.repairSpells = _repairSpells;

/**
 * Put back whatever scaling a repaired spell had before.
 * @param {Actor} actor
 * @returns {Promise<string[]>} names restored
 */
/** Does this item carry a correction this module wrote? */
function _hasSpellwrightRepair(item) {
  return (item?.getFlag?.("spellwright", "originalScaling")?.length ?? 0) > 0
    || item?.getFlag?.("spellwright", "originalTargetCount") !== undefined;
}
Spellwright.hasSpellwrightRepair = _hasSpellwrightRepair;

/**
 * Put back whatever one item had before this module corrected it.
 * @param {Item} item
 * @param {Actor} [actor]  named in the console note if the write fails
 * @returns {Promise<boolean>} whether anything was restored
 */
async function _undoItem(item, actor) {
  const original = item.getFlag?.("spellwright", "originalScaling") ?? [];
  const originalCount = item.getFlag?.("spellwright", "originalTargetCount");
  if (!original.length && originalCount === undefined) return false;
  const update = {};
  if (originalCount !== undefined) {
    update["system.target.affects.count"] = originalCount;
    update["flags.spellwright.-=originalTargetCount"] = null;
  }
  const edited = new Map();
  for (const entry of original) {
    const activity = item.toObject().system.activities?.[entry.activityId];
    if (entry.field === "healing") {
      if (activity?.healing) update[`system.activities.${entry.activityId}.healing.scaling`] = entry.scaling;
      continue;
    }
    if (!activity?.damage?.parts) continue;
    if (!edited.has(entry.activityId)) edited.set(entry.activityId, foundry.utils.deepClone(activity.damage.parts));
    const parts = edited.get(entry.activityId);
    parts[entry.partIndex].scaling = entry.scaling;
    update[`system.activities.${entry.activityId}.damage.parts`] = parts;
  }
  if (original.length) update["flags.spellwright.-=originalScaling"] = null;
  return _write(item, update, actor);
}

/**
 * Put back whatever scaling this module corrected on an actor's spells.
 * Only reads flags a previous repair wrote, so it works even when repairs.js
 * is missing. A correction that cannot be written back is skipped, named in
 * `failed`, and the rest are still restored.
 * @param {Actor} actor
 * @param {object} [opts]
 * @param {string[]} [opts.failed]  receives the names that could not be restored
 * @returns {Promise<string[]>} names restored
 */
async function _undoRepairs(actor, { failed = [] } = {}) {
  const restored = [];
  for (const item of actor?.items ?? []) {
    if (!_hasSpellwrightRepair(item)) continue;
    if (await _undoItem(item, actor)) restored.push(item.name);
    else failed.push(item.name);
  }
  return restored;
}
Spellwright.undoRepairs = _undoRepairs;
})();
