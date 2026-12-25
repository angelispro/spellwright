/**
 * spellwright | willing.js
 * 0.24.0: a willing ally does not have to save. Some spells only give a save
 * to a creature that does not want them (Enlarge/Reduce, Levitate,
 * Polymorph). When the caster targets an ally with one, their screen asks
 * whether to skip the save. A skipped save counts as failed, so the spell
 * takes effect and midi-qol carries on as it always does.
 */
globalThis.Spellwright ??= {};

/* spellwright: scoped */
(() => {

const _plain = (html) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;|\u00a0/g, " ").replace(/\u2019|&rsquo;/g, "'").replace(/\s+/g, " ").toLowerCase();

/** Does the spell's own text give the save only to a creature that does not want it, or let one choose to fail? Pure. */
Spellwright.savesUnwillingOnly = (html) =>
  /\bunwilling\b|\b(?:isn't|is not|aren't|are not) willing\b|\b(?:choos\w*|elects?) to (?:fail|forgo|skip)\b|\b(?:doesn't|does not) (?:want|wish) to\b/.test(_plain(html));

// Chris's Premades and Gambit's Premades ship spells with an empty description, so nothing can be read there.
// These are the spells whose save is only for the unwilling, or can be given up, in either rules version.
const KNOWN = new Set(["enlarge/reduce", "levitate", "polymorph", "mass polymorph", "true polymorph", "resilient sphere", "otiluke's resilient sphere", "seeming", "scatter", "vortex warp", "calm emotions", "plane shift"]);
/** The text decides; a blank one falls back on the names above. Pure over item-like objects. */
Spellwright.givesWillingChoice = (item) => {
  const html = item?.system?.description?.value;
  if (_plain(html).trim()) return Spellwright.savesUnwillingOnly(html);
  const names = [item?.name, item?.system?.identifier?.replace(/-/g, " ")].map((n) => String(n ?? "").replace(/\u2019/g, "'").trim().toLowerCase());
  return KNOWN.has(names[0]) || names[1] === "enlarge reduce" || KNOWN.has(names[1]);
};

/**
 * The allies worth asking about. Pure over token-like objects.
 * The caster is willing already: `self` lists them, and nobody is asked.
 */
Spellwright.willingAllies = (targets, caster, side) => {
  const out = { self: [], ask: [] };
  for (const t of targets ?? []) {
    if (!t?.actor?.uuid) continue;
    if (t.actor.uuid === caster?.uuid) out.self.push(t);
    else if ((t.document?.disposition ?? null) === side) out.ask.push(t);
  }
  return out;
};

/** The question. Resolves the actor uuids whose save is skipped; closing the window skips nobody. */
Spellwright.askWilling = async (spell, allies) => {
  const D2 = foundry.applications?.api?.DialogV2;
  if (!D2?.wait || !allies.length) return [];
  const loc = (k, d) => (d ? game.i18n.format(`SPELLWRIGHT.Willing.${k}`, d) : game.i18n.localize(`SPELLWRIGHT.Willing.${k}`));
  const esc = foundry.utils.escapeHTML ?? ((s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`));
  const one = allies.length === 1;
  const content = one
    ? `<p>${esc(loc("One", { name: allies[0].name, spell }))}</p>`
    : `<p>${esc(loc("Many", { spell }))}</p>${allies.map((t) => `<label class="sw-willing"><input type="checkbox" name="who" value="${esc(t.actor.uuid)}" checked> ${esc(t.name)}</label>`).join("")}`;
  const open = () => D2.wait({
    window: { title: spell },
    content,
    buttons: [
      { action: "skip", label: loc("Skip"), default: true, callback: (event, button) => (one ? [allies[0].actor.uuid] : [...button.form.querySelectorAll('input[name="who"]:checked')].map((i) => i.value)) },
      { action: "roll", label: loc("Roll"), callback: () => [] }
    ],
    rejectClose: false
  });
  const kit = globalThis.CombatKit;
  const answer = kit?.inTurn ? await kit.inTurn(open, { fallback: null, label: spell }) : await open();
  return Array.isArray(answer) ? answer : [];
};

/** midi-qol.preCheckSaves, awaited on the caster's screen: ask, then let the willing ones fail without a roll. */
Spellwright.onWillingSaves = async (workflow) => {
  try {
    if (Spellwright.safeSettings?.().askWilling === false) return;
    const item = workflow?.item;
    if (item?.type !== "spell" || !workflow.saveActivity?.save || typeof workflow.getFriendlyTargetRoll !== "function") return;
    // The save repeated each turn, and concentration, are nobody's choice here.
    if (workflow.workflowOptions?.isOverTime || item.flags?.["midi-qol"]?.isOverTime || item.flags?.["midi-qol"]?.isConcentrationCheck) return;
    if (!Spellwright.givesWillingChoice(item)) return;
    const side = workflow.token?.document?.disposition ?? (workflow.actor?.type === "npc" ? -1 : 1);
    const { self, ask } = Spellwright.willingAllies(new Set([...(workflow.hitTargets ?? []), ...(workflow.hitTargetsEC ?? [])]), workflow.actor, side);
    const willing = new Set([...self.map((t) => t.actor.uuid), ...(ask.length ? await Spellwright.askWilling(item.name, ask) : [])]);
    if (!willing.size) return;
    // Read by Marshal too: no Epic Roll and no Legendary Resistance for a save nobody makes.
    workflow.spellwrightWilling = willing;
    const midi = Object.getPrototypeOf(workflow).getFriendlyTargetRoll;
    // midi-qol's own way of failing a friend's save, for these actors only.
    workflow.getFriendlyTargetRoll = function (details) {
      return willing.has(details?.actorUuid) ? new CONFIG.Dice.BasicRoll("-1").evaluate() : midi.call(this, details);
    };
  } catch (err) {
    console.error("Spellwright | could not ask about a willing ally; the save is rolled", err);
  }
};
/** midi-qol.postCheckSaves: whatever else touched the numbers, a willing ally has failed. */
Spellwright.onWillingSaved = (workflow) => {
  const willing = workflow?.spellwrightWilling;
  if (!willing?.size) return;
  delete workflow.getFriendlyTargetRoll;
  for (const t of [...(workflow.saves ?? [])]) if (willing.has(t.actor?.uuid)) { workflow.saves.delete(t); workflow.failedSaves?.add(t); }
};

Spellwright.registerWilling = () => {
  Hooks.on("midi-qol.preCheckSaves", Spellwright.onWillingSaves);
  Hooks.on("midi-qol.postCheckSaves", Spellwright.onWillingSaved);
};

})();
