/**
 * The Spellwright - undo the SRD scaling corrections.
 * Paste into a Script macro. GM only. Puts back whatever each spell had before.
 */
const actor = canvas.tokens?.controlled?.[0]?.actor ?? game.user.character;
if (!actor) ui.notifications.warn("Select a token, or assign yourself a character.");
else if (!game.user.isGM) ui.notifications.warn("Only the GM can rewrite spell data.");
else {
  const api = game.modules.get("spellwright")?.api;
  if (!api?.undoRepair) ui.notifications.error("The Spellwright is not loaded.");
  else {
    const names = await api.undoRepair(actor);
    ui.notifications.info(names.length
      ? `Restored original scaling on: ${names.join(", ")}`
      : `${actor.name}: nothing to restore.`);
  }
}
