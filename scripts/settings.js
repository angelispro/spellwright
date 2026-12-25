/**
 * spellwright | settings.js
 * The settings and one derived guard.
 *
 * promptOnCast and showDiagnostic are per-player: one player wanting the prompt
 * should not force it on the rest of the table. The item-force rule is the GM's
 * ruling, so its three settings are world-scoped.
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


const MODULE_ID = "spellwright";
Spellwright.MODULE_ID = MODULE_ID;

/** Safe defaults, used when a setting has not been written yet. */
const DEFAULTS = Object.freeze({
  promptOnCast: true,
  // Off by default since 0.10.0: a reason line on every prompt is noise mid-combat.
  showDiagnostic: false,
  announceGains: true,
  allowItemForce: false,
  itemForceRollKey: "arcana",
  itemForceDC: 15,
  // Inked motion. "off" (or the system's reduce-motion switch) shows every
  // end state at once; see motion.js.
  motion: "full",
  // Rings of light round the caster's token while a level is chosen, and
  // their burst on the cast (rings.js). Each screen decides what it draws.
  castRings: true,
  // 0.24.0: ask the caster whether an ally skips a save the spell gives only to the unwilling (willing.js).
  askWilling: true
});
Spellwright.SETTING_DEFAULTS = DEFAULTS;

/** Is the optional Epic Rolls 5e module present and running? */
function _epicRollsActive() {
  return game.modules.get("epic-rolls-5e")?.active === true;
}
Spellwright.epicRollsActive = _epicRollsActive;

function _register() {
  const reg = (key, data) =>
    game.settings.register(MODULE_ID, key, {
      name: `SPELLWRIGHT.Settings.${key}.Name`,
      hint: `SPELLWRIGHT.Settings.${key}.Hint`,
      config: true,
      default: DEFAULTS[key],
      ...data
    });

  reg("promptOnCast", { scope: "client", type: Boolean });
  reg("showDiagnostic", { scope: "client", type: Boolean });
  reg("announceGains", { scope: "client", type: Boolean });
  reg("allowItemForce", { scope: "world", type: Boolean });
  reg("itemForceRollKey", {
    scope: "world",
    type: String,
    choices: { arcana: "DND5E.SkillArc", spellcasting: "DND5E.SpellAbility" }
  });
  reg("itemForceDC", { scope: "world", type: Number });
  reg("motion", {
    scope: "client",
    type: String,
    choices: { full: "SPELLWRIGHT.Settings.motion.Full", off: "SPELLWRIGHT.Settings.motion.Off" }
  });
  reg("castRings", { scope: "client", type: Boolean });
  reg("askWilling", { scope: "world", type: Boolean });
  // 0.17.0: one short line a setting in Configure Settings, the whole explanation behind a ?.
  Hooks.on("renderSettingsConfig", (app, html) => {
    try { Spellwright.dressSettings(app, html); } catch (err) { console.error("Spellwright | settings hints", err); }
  });
  // The combat kit's one motion and sound switch (combat-kit.js); shown only by
  // the first active kit module, so it may live here or in another module.
  globalThis.CombatKit?.register?.(MODULE_ID);
  // A key that opens the console for the selected token's character, else your own.
  try {
    game.keybindings?.register?.(MODULE_ID, "openConsole", {
      name: "SPELLWRIGHT.Keys.Open.Name",
      hint: "SPELLWRIGHT.Keys.Open.Hint",
      editable: [{ key: "KeyU", modifiers: ["Shift"] }],
      onDown: () => { Spellwright.openConsoleForMe?.(); return true; }
    });
  } catch (err) {
    console.error("Spellwright | could not register the console key", err);
  }
  // Where this player last left the console, so it reopens there and not over
  // the middle of the map. Hidden: it is written by dragging the window.
  game.settings.register(MODULE_ID, "consolePosition", { scope: "client", config: false, type: Object, default: {} });
  // How many chris-premades conflicts this GM was last told about at load (0.18.0), so the warning shows once
  // and again only when the number changes.
  game.settings.register(MODULE_ID, "cprWarned", { scope: "client", config: false, type: Number, default: 0 });
  // 0.19.3: whether this screen has been told once that Shift skips the question (the tip on a cancelled cast).
  game.settings.register(MODULE_ID, "shiftTipSeen", { scope: "client", config: false, type: Boolean, default: false });

  // The repair window, as a GM-only button in Configure Settings. Built here,
  // inside init, never at load: this file must not touch a Foundry namespace
  // while it is being parsed.
  try {
    const Base = foundry.applications?.api?.ApplicationV2;
    if (Base && game.settings.registerMenu) {
      class SpellwrightRepairMenu extends Base {
        async render() {
          if (typeof Spellwright.openRepairDialog === "function") await Spellwright.openRepairDialog();
          else ui.notifications.error(game.i18n.localize("SPELLWRIGHT.Error.RepairsUnavailable"));
          return this;
        }
      }
      game.settings.registerMenu(MODULE_ID, "repairMenu", {
        name: "SPELLWRIGHT.Repair.MenuName",
        label: "SPELLWRIGHT.Repair.MenuLabel",
        hint: "SPELLWRIGHT.Repair.MenuHint",
        icon: "fa-solid fa-wrench",
        type: SpellwrightRepairMenu,
        restricted: true
      });
    }
  } catch (err) {
    console.error("Spellwright | could not register the repair menu", err);
  }
}
Spellwright.registerSettings = _register;

/** Show the chris-premades warning for n conflicts? Only when there are some and the number differs from the last one shown. */
Spellwright.shouldWarnCpr = (n) => {
  if (!(n > 0)) return false;
  let last = 0;
  try { last = Number(game.settings.get(MODULE_ID, "cprWarned")) || 0; } catch (err) { last = 0; }
  return n !== last;
};
/**
 * 0.19.3: the line for a cast the player cancelled (Escape, the close button). The first time on this screen it carries
 * the Shift tip; after that, only the plain line, so it never nags over a session. Returns the lang key.
 */
Spellwright.cancelNoteKey = () => {
  let seen = false;
  try { seen = game.settings.get(MODULE_ID, "shiftTipSeen") === true; } catch (err) { seen = false; }
  if (seen) return "SPELLWRIGHT.CastCancelledShort";
  try { game.settings.set(MODULE_ID, "shiftTipSeen", true)?.catch?.(() => {}); } catch (err) { /* the tip shows again next time */ }
  return "SPELLWRIGHT.CastCancelled";
};
/** Remember the number shown (0 once they are all undone, so a new one later is told again). */
Spellwright.rememberCprWarning = (n) => {
  try {
    const value = Number(n) || 0;
    if ((Number(game.settings.get(MODULE_ID, "cprWarned")) || 0) !== value) game.settings.set(MODULE_ID, "cprWarned", value)?.catch?.(() => {});
  } catch (err) { /* a client setting that cannot be written only means the warning shows again next load */ }
};

/**
 * Current values, with two safety rules applied:
 *   a setting that has not been written yet reads as its default, not undefined;
 *   allowItemForce is false whenever Epic Rolls 5e is missing, because the rule
 *   cannot be adjudicated without it.
 * @returns {object}
 */
function _settings() {
  const read = (key) => {
    const v = game.settings.get(MODULE_ID, key);
    return v === undefined || v === null ? DEFAULTS[key] : v;
  };
  const out = {
    promptOnCast: read("promptOnCast") === true,
    showDiagnostic: read("showDiagnostic") === true,
    announceGains: read("announceGains") === true,
    allowItemForce: read("allowItemForce") === true,
    itemForceRollKey: read("itemForceRollKey"),
    itemForceDC: Number(read("itemForceDC")) || DEFAULTS.itemForceDC,
    motion: read("motion") === "off" ? "off" : "full",
    castRings: read("castRings") !== false,
    askWilling: read("askWilling") !== false
  };
  if (!_epicRollsActive()) out.allowItemForce = false;
  return out;
}
Spellwright.settings = _settings;

/**
 * 0.17.0 (the kit's settings trim, after Bestiary 0.54.0): each Spellwright setting in Foundry's list shows one short line
 * (SPELLWRIGHT.Short.<name>) and keeps its whole explanation behind a ? that opens under it. A setting with no short line is left.
 * The name is the one in the hint's key; a hint written out in full (the combat kit's switch) or under another key (the
 * repair menu's) goes by the setting's or menu's own key.
 */
const _esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
Spellwright.helpHtml = (short, full) => `${_esc(short)} <details class="sw-sethelp"><summary title="${_esc(game.i18n.localize("SPELLWRIGHT.Short.Help"))}" aria-label="${_esc(game.i18n.localize("SPELLWRIGHT.Short.Help"))}">?</summary><span class="sw-sethelp-full">${_esc(full)}</span></details>`;
Spellwright.shortenHints = (tab) => {
  // 0.17.1: the menu button (Correct spell scaling) too, by its own key. Foundry 13 draws a menu's row round a
  // button[data-key="<module>.<key>"], and game.settings.menus is keyed the same way.
  const rows = [
    ...[...game.settings.settings].filter(([, cfg]) => cfg.config).map(([id, cfg]) => [`[name="${id}"]`, cfg, cfg.key]),
    ...[...(game.settings.menus ?? [])].map(([id, cfg]) => [`button[data-key="${id}"]`, cfg, id.slice(MODULE_ID.length + 1)])
  ];
  for (const [selector, cfg, key] of rows) {
    if (cfg.namespace !== MODULE_ID || typeof cfg.hint !== "string") continue;
    const name = cfg.hint.match(/^SPELLWRIGHT\.Settings\.(\w+)\.Hint$/)?.[1] ?? key;
    const shortKey = `SPELLWRIGHT.Short.${name}`;
    if (!game.i18n.has(shortKey)) continue;
    const hint = tab.querySelector(selector)?.closest(".form-group")?.querySelector(".hint");
    if (!hint || hint.dataset.swShort) continue;
    hint.dataset.swShort = "1";
    hint.innerHTML = Spellwright.helpHtml(game.i18n.localize(shortKey), game.i18n.localize(cfg.hint));
  }
};
/** Configure Settings: Spellwright's own tab, for the GM and for players' own rows alike. */
Spellwright.dressSettings = (app, html) => {
  const root = typeof html?.querySelector === "function" ? html : html?.[0]; if (!root) return;
  Spellwright.shortenHints(root.querySelector(`section.tab[data-tab="${MODULE_ID}"]`) ?? root.querySelector(`[data-tab="${MODULE_ID}"]`) ?? root);
};
})();
