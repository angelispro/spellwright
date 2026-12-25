/**
 * spellwright | spellwright.js
 * Entry point. Registers settings and the three hooks, once, and publishes the
 * small public API other macros can call.
 *
 * Loaded last: every other file has attached its functions to the namespace by
 * the time this runs.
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
 * This file owns the module id as a literal, deliberately.
 *
 * It used to read Spellwright.MODULE_ID, which settings.js defines. On a server
 * where settings.js failed to load, that was undefined, so
 * game.modules.get(undefined) returned undefined and assigning .api on it threw
 * -- aborting init after the hooks were registered but before the api existed.
 * The result looked like three unrelated faults: upcasting worked, Configure
 * Settings was empty, and every macro reported "The Spellwright is not loaded".
 * The entry point must not depend on another script to know its own name.
 */
const SPELLWRIGHT_ID = "spellwright";

Hooks.once("ready", () => {
  try {
    if (!game.user?.isGM || typeof Spellwright.countCprConflicts !== "function") return;
    const n = Spellwright.countCprConflicts();
    // Told once, not at every load: again only when the number changes, so a
    // GM who has seen it is not nagged each session.
    const tell = typeof Spellwright.shouldWarnCpr === "function" ? Spellwright.shouldWarnCpr(n) : n > 0;
    if (tell) ui.notifications.warn(game.i18n.format("SPELLWRIGHT.Repair.CprWarning", { count: n }),
      { permanent: true });
    Spellwright.rememberCprWarning?.(n);
  } catch (err) {
    console.error("Spellwright | could not check for CPR conflicts", err);
  }
});

Hooks.once("init", () => {
  if (game.system.id !== "dnd5e") {
    return console.warn("Spellwright | not a dnd5e world; standing down");
  }
  // Register whatever DID load, rather than standing the whole module down.
  //
  // The first version of this guard returned early when anything was missing,
  // which meant one failed script also cost the settings, and the module then
  // looked identical to one that does nothing at all: no button, nothing in
  // Configure Settings, nowhere for the GM to even see it was installed. That
  // is exactly how a real deployment failure presented (2026-09-03). Settings
  // come first now, so the module is always visible and configurable, and each
  // hook is registered on its own merits.
  const step = (name, run) => {
    if (typeof Spellwright[name] !== "function") return name;
    try { run(); return null; }
    catch (err) { console.error(`Spellwright | ${name} failed`, err); return name; }
  };

  const failed = [
    step("registerSettings", () => Spellwright.registerSettings()),
    step("registerCastHooks", () => Spellwright.registerCastHooks()),
    step("registerSpiritWeapon", () => Spellwright.registerSpiritWeapon()),
    step("registerWilling", () => Spellwright.registerWilling()),
    step("registerPromptHook", () => Spellwright.registerPromptHook()),
    step("registerSheetButton", () => Spellwright.registerSheetButton()),
    step("registerHeaderControl", () => Spellwright.registerHeaderControl()),
    step("registerContextMenu", () => Spellwright.registerContextMenu()),
    step("registerMotion", () => Spellwright.registerMotion())
  ].filter(Boolean);

  // The rings of light are decoration: without them every cast still works, so
  // a server that has not been restarted since the update (the manifest, and
  // with it the list of scripts, is read once at start) only goes without.
  if (typeof Spellwright.registerRings === "function") step("registerRings", () => Spellwright.registerRings());
  else console.warn("Spellwright | the rings of light are not loaded; restart the Foundry server to pick up the new script");

  if (typeof Spellwright.openConsole !== "function") failed.push("openConsole");

  if (failed.length) {
    console.error("Spellwright | these parts did not load:", failed.join(", "));
    Hooks.once("ready", () => ui.notifications.error(
      game.i18n.format("SPELLWRIGHT.Error.PartialLoad", { missing: failed.join(", ") })));
  }

  const self = game.modules.get(SPELLWRIGHT_ID);
  if (!self) {
    return console.error(`Spellwright | no module registered as "${SPELLWRIGHT_ID}"; standing down`);
  }
  self.api = {
    open: (actor) => Spellwright.openConsole(actor ?? game.user.character),
    settings: () => Spellwright.safeSettings(),
    repair: (actor, opts) => Spellwright.repairSpells(actor, opts),
    undoRepair: (actor) => Spellwright.undoRepairs(actor),
    // Replay an animation on demand, changing nothing in the game. GM only.
    //   api.motion.demo("rings", token, { level: 5 })
    // lights the rings to 5th round the token (the selected one when left
    // out), then bursts them. Add everyone: true to send the burst to the
    // other screens too.
    motion: {
      demo: (name, token, opts) => (typeof Spellwright.motionDemo === "function"
        ? Spellwright.motionDemo(name, token, opts) : false)
    }
  };
});
})();
