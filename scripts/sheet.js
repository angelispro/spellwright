/**
 * spellwright | sheet.js
 * Puts the console one click away on the character sheet's Spells tab.
 *
 * Injected on render rather than through a template override, so any sheet
 * that keeps the dnd5e markup gets the button and no sheet is broken by its
 * absence.
 *
 * dnd5e 5.2.5's character sheet is ApplicationV2-based (CharacterActorSheet
 * extends BaseActorSheet, an ActorSheetV2), so the hook is renderActorSheetV2,
 * not the ApplicationV1 renderActorSheet. Its handler receives (app, html,
 * data) with html already an HTMLElement in v13, but the defensive check below
 * is kept in case a future version reverts to a jQuery-wrapped element.
 *
 * The anchor is [data-tab="spells"] section.top, confirmed against the
 * installed 5.2.5 system's own source: CharacterActorSheet.PARTS.spells
 * (dnd5e.mjs) points at templates/actors/tabs/creature-spells.hbs, whose root
 * element is <section class="tab {{tab.cssClass}}" data-tab="{{tab.id}}" ...>
 * with tab.id "spells" (per static TABS), and which always renders a nested
 * <section class="top"> holding the spellcasting cards, regardless of how many
 * spellcasting abilities the actor has. [data-tab="spells"] itself, the outer
 * section, is the fallback if a future version restructures what is inside it.
 *
 * An earlier attempt anchored on .spellbook-filters from
 * templates/actors/parts/actor-spellbook.hbs; that file turned out to be
 * preloaded as a Handlebars partial but never actually rendered by any PARTS
 * entry, so the selector matched nothing. Anchor changes here need to be
 * re-verified against the template dnd5e.mjs actually wires up, not just
 * against a plausibly-named file in templates/.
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


function _injectButton(app, element) {
  const actor = app.document ?? app.actor;
  if (actor?.type !== "character" || !actor.isOwner) return;
  const root = element instanceof HTMLElement ? element : element?.[0];
  // A CHAIN, not one selector. dnd5e's spells tab markup has already moved
  // once between versions, and a single hardcoded anchor is why the button
  // vanished on a 5.3.0 world while working on 5.2.5. Anything that matches is
  // good enough; if none do, the header control added by _registerHeaderControl
  // still gets the player to the console, so a markup change can never leave
  // the module unreachable again.
  const tab = root?.querySelector('[data-tab="spells"], .tab.spells, section.spells');
  const header = tab?.querySelector("section.top")
    ?? tab?.querySelector(".spellbook-filters, .inventory-filters, .items-header, .spellcasting")
    ?? tab;
  if (!header || header.querySelector(".spellwright-open")) return;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "spellwright-open";
  // No icon element: the artwork is the button's own background, so a
  // thumbnail beside the label would just repeat it.
  button.textContent = game.i18n.localize("SPELLWRIGHT.SheetButton");
  button.addEventListener("click", () => {
    // console.js attaches openConsole and is loaded before this file, so a
    // missing function means that script failed to parse: a bad edit, or a
    // client still holding a half-updated copy after the module was reinstalled
    // under a live session. Say so, rather than throwing a bare TypeError into
    // the console where the player will never see it.
    if (typeof Spellwright.openConsole !== "function") {
      return ui.notifications.error(game.i18n.localize("SPELLWRIGHT.Error.NotLoaded"));
    }
    Spellwright.openConsole(actor);
  });
  header.append(button);
}
Spellwright.injectSheetButton = _injectButton;

function _registerSheetButton() {
  // renderActorSheetV2 fires on every re-render, so the idempotence guard in
  // _injectButton (bailing when .spellwright-open already exists within the
  // matched anchor) is load bearing, not decorative: without it the button
  // would multiply per render.
  Hooks.on("renderActorSheetV2", (app, element) => {
    try { _injectButton(app, element); }
    catch (err) { console.error("Spellwright | could not add the sheet button", err); }
  });
}
Spellwright.registerSheetButton = _registerSheetButton;

/**
 * The version-proof route to the console: a control in the sheet's own header
 * menu, added through Foundry's API rather than by finding a place in dnd5e's
 * markup.
 *
 * getHeaderControls fires for every class in the sheet's inheritance chain
 * (foundry.mjs:27382 and 27966), so listening on ActorSheetV2 covers dnd5e's
 * character sheet and anything built on it, in any system version. The inline
 * button above is the nicer placement; this is the one that cannot break.
 */
function _registerHeaderControl() {
  Hooks.on("getHeaderControlsActorSheetV2", (app, controls) => {
    try {
      const actor = app.document ?? app.actor;
      if (actor?.type !== "character" || !actor.isOwner) return;
      if (!Array.isArray(controls)) return;
      if (controls.some((c) => c.action === "spellwrightOpen")) return;
      controls.push({
        icon: "sw-icon",
        label: "SPELLWRIGHT.SheetButton",
        action: "spellwrightOpen",
        onClick: () => {
          if (typeof Spellwright.openConsole !== "function") {
            return ui.notifications.error(game.i18n.localize("SPELLWRIGHT.Error.NotLoaded"));
          }
          Spellwright.openConsole(actor);
        }
      });
    } catch (err) {
      console.error("Spellwright | could not add the sheet header control", err);
    }
  });
}
Spellwright.registerHeaderControl = _registerHeaderControl;

/**
 * "Don't ask for this spell": a flag on the spell itself, so it follows the
 * character to every device the player uses. Read by the on-cast prompt
 * (prompt.js); browse mode still lists the spell and offers "Ask again".
 * @param {Item} item
 * @returns {boolean}
 */
function _isMuted(item) {
  // Read the data directly: getFlag throws for a module scope Foundry does not
  // consider active, and this runs inside every cast's hook.
  return item?.flags?.spellwright?.dontAsk === true;
}
Spellwright.isMuted = _isMuted;

/**
 * @param {Item} item
 * @param {boolean} muted
 * @returns {Promise<*>}
 */
async function _setMuted(item, muted) {
  if (!item?.isOwner) return null;
  return item.update(muted ? { "flags.spellwright.dontAsk": true } : { "flags.spellwright.-=dontAsk": null });
}
Spellwright.setMuted = _setMuted;

/**
 * The console, focused on one spell: the entry a click on "Upcast…" opens.
 * Its first activity that a player casts (never one chris-premades fires
 * itself), or null when the spell has none.
 * @param {Actor} actor
 * @param {Item} item
 * @returns {{activity: object, entryId: string}|null}
 */
function _focusFor(actor, item) {
  const entry = Spellwright.collectEntries(actor).find((e) => e.itemId === item.id);
  const activity = entry ? item.system?.activities?.get?.(entry.activityId) : null;
  return activity ? { activity, entryId: entry.id } : null;
}
Spellwright.focusFor = _focusFor;

/**
 * "Upcast…" at the top of a leveled spell's right-click menu on the sheet,
 * opening the console on that spell, so a player never hunts for it in the
 * browse list. dnd5e's own hook (dnd5e.mjs:62026) on its item context menu.
 */
function _registerContextMenu() {
  Hooks.on("dnd5e.getItemContextOptions", (item, options) => {
    try {
      if (!Array.isArray(options) || item?.type !== "spell") return;
      const actor = item.actor;
      if (!actor || actor.type !== "character" || !item.isOwner) return;
      if (!(Number(item.system?.level) > 0) || Spellwright.isCachedSpell?.(item)) return;
      // name/callback for Foundry 13, label/onClick for 14 (which warns on the old pair).
      const upcast = () => {
        const focus = _focusFor(actor, item);
        return Spellwright.openConsole(actor, focus ?? {});
      };
      options.unshift({
        name: "SPELLWRIGHT.ContextUpcast",
        label: "SPELLWRIGHT.ContextUpcast",
        icon: '<i class="fa-solid fa-wand-sparkles fa-fw"></i>',
        callback: upcast,
        onClick: upcast
      });
      // "Ask again" lives here too, not only in browse mode; and its opposite.
      const muted = _isMuted(item);
      const toggle = async () => {
        await _setMuted(item, !muted);
        ui.notifications?.info?.(game.i18n.format(muted ? "SPELLWRIGHT.AskAgainDone" : "SPELLWRIGHT.DontAskDone", { spell: item.name }));
      };
      const askLabel = muted ? "SPELLWRIGHT.ContextAskAgain" : "SPELLWRIGHT.ContextDontAsk";
      options.splice(1, 0, {
        name: askLabel,
        label: askLabel,
        icon: muted ? '<i class="fa-solid fa-comment fa-fw"></i>' : '<i class="fa-solid fa-comment-slash fa-fw"></i>',
        callback: toggle,
        onClick: toggle
      });
    } catch (err) {
      console.error("Spellwright | could not add Upcast to the spell menu", err);
    }
  });
}
Spellwright.registerContextMenu = _registerContextMenu;
})();
