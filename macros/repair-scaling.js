/**
 * The Spellwright - correct SRD spell scaling.
 *
 * Paste into a Script macro. GM only. Select a token, or have a character
 * assigned, then run it.
 *
 * dnd5e's SRD data gets five spells wrong: Ice Storm, Flame Strike and Wall of
 * Ice scale roughly double what the rules grant, and Magic Missile and
 * Scorching Ray do not scale at all. This rewrites the scaling on that actor's
 * copies so dnd5e itself computes the right numbers, which means midi-qol,
 * chris-premades and the chat card all see them too.
 *
 * It is reversible: the previous values are stored on each item.
 */
const actor = canvas.tokens?.controlled?.[0]?.actor ?? game.user.character;
if (!actor) ui.notifications.warn("Select a token, or assign yourself a character.");
else if (!game.user.isGM) ui.notifications.warn("Only the GM can rewrite spell data.");
else {
  const api = game.modules.get("spellwright")?.api;
  if (!api?.repair) ui.notifications.error("The Spellwright is not loaded.");
  else {
    const preview = await api.repair(actor, { dryRun: true });
    if (!preview.length) ui.notifications.info(`${actor.name}: no spell scaling needs correcting.`);
    else {
      const list = preview.map((r) => `<li><b>${r.spell}</b>: ${r.rule}</li>`).join("");
      const go = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Correct spell scaling" },
        content: `<p>Rewrite scaling on ${preview.length} of ${actor.name}'s spells?</p><ul>${list}</ul>`
                 + `<p>Reversible: run the undo macro to put the old values back.</p>`
      });
      if (go) {
        const done = await api.repair(actor);
        ChatMessage.create({ whisper: [game.user.id], content:
          `<h3>Spellwright: scaling corrected</h3><ul>${done.map((r) => `<li><b>${r.spell}</b>: ${r.rule}</li>`).join("")}</ul>` });
      }
    }
  }
}
