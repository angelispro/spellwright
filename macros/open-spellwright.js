/**
 * The Spellwright: open the console.
 *
 * Paste this into a new Script macro and drag it to your hotbar. It opens the
 * console for your assigned character, or for whichever token you have
 * selected.
 */
const actor = canvas.tokens?.controlled?.[0]?.actor ?? game.user.character;
if (!actor) ui.notifications.warn("Select your token, or assign yourself a character.");
else game.modules.get("spellwright")?.api?.open(actor);
