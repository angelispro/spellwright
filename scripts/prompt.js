/**
 * spellwright | prompt.js
 * The on-cast hook: opens the focused console exactly where dnd5e 5.2.5 would
 * have cast silently at base level.
 *
 * Returning false from dnd5e.preUseActivity cancels the cast (dnd5e.mjs:7351).
 * This hook returns false ONLY when it has opened the console, because the
 * console then performs the cast itself. Every other path returns true and the
 * system proceeds untouched - including every path that throws, because a bug
 * here must never stop a player casting.
 *
 * openConsole is async. The hook itself stays synchronous (an async hook
 * cannot cancel a cast: Hooks.call treats a returned Promise as "proceed",
 * not as false), so a console-open failure that surfaces after this function
 * has already returned false is caught with its own .catch and reported to
 * the player, rather than silently swallowing a cancelled action.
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
 * Read the live documents into the plain object shouldPrompt wants.
 * @param {object} activity
 * @param {Actor} actor
 * @returns {object}
 */
function _buildTriggerContext(activity, actor) {
  const item = activity.item;
  const isSpell = item?.type === "spell";
  const spellLevel = Number(item?.system?.level) || 0;
  const spells = actor?.system?.spells ?? {};
  const hasHigherSlot = Spellwright.hasHigherSlot(spellLevel, spells);

  // Only pay for the formula comparison once the cheap gates have passed.
  // Check every slot the actor actually owns above the base level, not just
  // the next one up: a formula like floor(@scaling/2)d6 is unchanged at +1
  // but changes at +2, and stopping at +1 would silently under-cast it with
  // no prompt. Stop at the first slot that does change the result.
  //
  // The spec names two change triggers: the damage/healing formula, and
  // target.affects.count. The target count is tested first, because it is one
  // string test where the formula test costs a getDamageConfig per candidate
  // slot. A spell that adds a target per level but no dice - Hold Person, and
  // its kind - was previously cast silently at base.
  let wouldChange = false;
  if (isSpell && spellLevel > 0 && hasHigherSlot) {
    wouldChange = Spellwright.scalesTargetCount(activity);
  }
  const higherLevels = (isSpell && spellLevel > 0 && hasHigherSlot)
    ? Spellwright.slotRail(spells).filter((s) => s.level > spellLevel && s.value > 0).map((s) => s.level)
    : [];
  // A spell that gains targets, darts or duration rather than dice: the gains
  // table says what a free higher slot would buy. Checked per slot, so Hunter's
  // Mark with only a 2nd-level slot free (which buys nothing) does not prompt.
  if (!wouldChange && higherLevels.length && typeof Spellwright.gainAtSlot === "function") {
    const opts = { rules: item?.system?.source?.rules ?? "", identifier: item?.system?.identifier };
    wouldChange = higherLevels.some((l) => !!Spellwright.gainAtSlot(item.name, spellLevel, l, opts));
  }
  if (isSpell && spellLevel > 0 && hasHigherSlot && !wouldChange) {
    const base = Spellwright.scaledFormulas(activity, 0);
    for (const level of higherLevels) {
      const scaling = Spellwright.scalingDelta(level, spellLevel);
      const up = Spellwright.scaledFormulas(activity, scaling);
      if (Spellwright.formulasDiffer(base, up)) {
        wouldChange = true;
        break;
      }
    }
  }

  return {
    isSpell,
    spellLevel,
    // Fail closed: anything other than an explicit false is treated as "dnd5e
    // will ask", because a false positive here prompts on every ordinary cast.
    vanillaOffersSlots: activity.requiresSpellSlot !== false,
    // Always false, and deliberately so. Forcing an item is reachable ONLY
    // from the console, by deliberate player action. dnd5e's item-cast branch
    // runs through a CastActivity, which never fires preUseActivity itself: it
    // delegates to spell.use() on a cached spell item (dnd5e.mjs:11355-11380),
    // and that cached spell has its method overridden to "spell"
    // (dnd5e.mjs:11433), so vanilla offers it a slot picker normally. An
    // itemCastLocked branch here could never be true.
    itemCastLocked: false,
    hasHigherSlot,
    wouldChange
  };
}
Spellwright.buildTriggerContext = _buildTriggerContext;

/**
 * Was dnd5e's own slot dialog switched off for a cast it would have asked about,
 * leaving the spell to go off at its base slot?
 *
 * midi-qol's "auto consume resources" (players default to "both" on Raiders)
 * sets dialog.configure = false inside its use() override, BEFORE dnd5e fires
 * preUseActivity (midi MidiActivityMixin.ts:638-679, dnd5e.mjs:7351). It only
 * restores the dialog when the automatic spend would fail, which is why a
 * player saw the upcast question only once their base-level slots ran out.
 *
 * Narrow on purpose. Every other reason a cast arrives without a dialog is
 * someone deciding the slot already, and must be left alone:
 * - a slot or level chosen by the caller (this console, Token Action HUD,
 *   chris-premades pinning a cast level): spell.slot is not the base slot, or
 *   scaling is above 0;
 * - an activity that does not spend the slot itself, a follow-up such as a
 *   summoned weapon's swing, which takes its level from the original cast;
 * - a cast handed down from an item or another activity (usage.cause);
 * - a cast told not to spend a slot (consume.spellSlot false).
 *
 * @param {object} activity
 * @param {object} usageConfig   as dnd5e prepared it (spell.slot defaults to base)
 * @param {object} dialogConfig
 * @returns {boolean}
 */
function _dialogSkipped(activity, usageConfig, dialogConfig) {
  if (dialogConfig?.configure !== false) return false;
  if (activity?.requiresSpellSlot !== true) return false;
  if (activity?.consumption?.spellSlot !== true) return false;
  if (usageConfig?.cause) return false;
  if (usageConfig?.consume?.spellSlot === false) return false;
  if (Number(usageConfig?.scaling) > 0) return false;
  const system = activity.item?.system ?? {};
  const level = Number(system.level) || 0;
  const model = globalThis.CONFIG?.DND5E?.spellcasting?.[system.method];
  const baseKey = model?.getSpellSlotKey?.(level) ?? `spell${level}`;
  const slot = usageConfig?.spell?.slot;
  return !slot || slot === baseKey;
}
Spellwright.dialogSkipped = _dialogSkipped;

/**
 * The hook body.
 * @param {object} activity
 * @param {object} usageConfig
 * @param {object} dialogConfig
 * @param {object} messageConfig
 * @param {Actor} [actorOverride]  tests pass the actor directly
 * @returns {boolean} false only when the console has taken over
 */
function _onPreUse(activity, usageConfig, dialogConfig, messageConfig, actorOverride) {
  try {
    // Never intercept a cast this module started: that would recurse.
    //
    // Matched on "a cast of ours is in flight", not on the activity id: a Cast
    // activity delegates to spell.use() on its cached spell item, so the
    // preUseActivity that lands mid-cast carries a different activity entirely.
    // This guard is safe where _onConsumption's could not be: the worst a false
    // positive does here is let a cast run unprompted, where _onConsumption
    // would have written to a sheet, so that one identifies the cast and its
    // actor before it touches anything (see cast.js).
    if (Spellwright.castInFlight ? Spellwright.castInFlight(Date.now(), activity) : Spellwright._pending) return true;
    // chris-premades fires some of a spell's activities itself (a Magic Missile
    // dart, a Spiritual Weapon swing), each through the full use() pipeline.
    // Those are not a player's cast and must never open the console.
    if (Spellwright.isInternalActivity?.(activity)) return true;
    // The player said "Don't ask for this spell".
    if (Spellwright.isMuted?.(activity?.item)) return true;
    // Shift held while casting: skip the question this once and cast at base.
    if (Spellwright.shiftHeld?.()) return true;

    const actor = actorOverride ?? activity?.actor;
    if (!actor) return true;
    // Match the sheet button's guard exactly: a player's own character, never
    // an NPC. A GM running an NPC that has both slots and innate spells would
    // otherwise be prompted on every such cast, all evening.
    if (actor.type !== "character" || actor.isOwner !== true) return true;

    const settings = Spellwright.safeSettings();
    const ctx = _buildTriggerContext(activity, actor);
    ctx.dialogSkipped = _dialogSkipped(activity, usageConfig, dialogConfig);
    if (!Spellwright.shouldPrompt(ctx, settings)) return true;

    const entryId = `${activity.item.id}.${activity.id}`;
    let opened;
    try {
      // dialogSkipped: "Cast at base" must keep dnd5e's dialog off, as midi-qol
      // had it. Reopening it there would ask the player the same question twice.
      opened = Spellwright.openConsole(actor, { activity, entryId, dialogSkipped: ctx.dialogSkipped, fromCast: true });
    } catch (err) {
      // Threw before returning a promise: nothing will open, so let the cast run.
      console.error("Spellwright | the console failed to open; letting the cast proceed", err);
      return true;
    }
    if (opened?.catch) {
      opened.catch((err) => {
        // The cast is already cancelled by the time this lands, so the honest
        // recovery is to say so rather than leave the player's action to vanish.
        console.error("Spellwright | the console failed to open after the cast was cancelled", err);
        ui.notifications.error(game.i18n.localize("SPELLWRIGHT.Error.ConsoleFailed"));
      });
    }
    return false;
  } catch (err) {
    console.error("Spellwright | the on-cast check failed; letting the cast proceed", err);
    return true;
  }
}
Spellwright._onPreUse = _onPreUse;

/**
 * Is Shift down right now? dnd5e reads Shift as "skip the dialog", so the
 * player who holds it gets the same from Spellwright: base level, no question.
 * @returns {boolean}
 */
function _shiftHeld() {
  try {
    return globalThis.game?.keyboard?.isModifierActive?.("Shift") === true;
  } catch (err) {
    return false;
  }
}
Spellwright.shiftHeld = _shiftHeld;

function _registerPromptHook() {
  Hooks.on("dnd5e.preUseActivity", (activity, usageConfig, dialogConfig, messageConfig) =>
    _onPreUse(activity, usageConfig, dialogConfig, messageConfig)
  );
}
Spellwright.registerPromptHook = _registerPromptHook;
})();
