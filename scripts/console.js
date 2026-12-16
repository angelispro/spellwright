/**
 * spellwright | console.js
 * The Spellwright console: a slot rail across the top, and what each entry
 * gains at the selected slot beneath it.
 *
 * Layout B from docs/mockups/console-variations.html, approved 2026-09-02.
 *
 * Two modes share one window. Focused mode is opened by a cast and restricts
 * both the rail and the body to that one spell; browse mode is opened by the
 * sheet button and shows everything.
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


/*
 * The Foundry namespaces this class extends are resolved LAZILY, on first use,
 * NOT at load time.
 *
 * Destructuring foundry.applications.api at the top of this file is what broke
 * the module on a live server (2026-09-03): module scripts are parsed early,
 * and on an instance with many modules that namespace was not populated yet, so
 * the destructure threw and this entire file died. Every other script loaded, so
 * the module reported itself active while missing its console, and the init
 * guard then stood the whole thing down. Nothing here may touch a Foundry
 * global until someone actually opens the console.
 */

/**
 * Resolve @-references so a preview reads "2d8 + 4" rather than "2d8 + @mod".
 * Display only: the trigger comparison stays on the raw formulas, where an
 * ability score changing must not read as the spell having scaled.
 * @param {string} formula
 * @param {object} activity
 * @returns {string}
 */
function _displayFormula(formula, activity) {
  const f = String(formula ?? "").trim();
  if (!f || !f.includes("@")) return f;
  try {
    const data = activity.getRollData ? activity.getRollData({ deterministic: true }) : {};
    return Roll.replaceFormulaData(f, data, { missing: "0" }).replace(/\s+/g, " ").trim();
  } catch (err) {
    return f;
  }
}
Spellwright.displayFormula = _displayFormula;

/**
 * One entry's preview at a candidate slot level.
 * @param {object} entry     { level }
 * @param {object} activity
 * @param {number} slotLevel
 * @returns {{formulas: string[], base: string[], changed: boolean}}
 */
function _previewRow(entry, activity, slotLevel) {
  const base = Spellwright.scaledFormulas(activity, 0);
  const scaling = Spellwright.scalingDelta(slotLevel, entry.level);
  const formulas = Spellwright.scaledFormulas(activity, scaling);
  return { formulas, base, changed: Spellwright.formulasDiffer(base, formulas) };
}
Spellwright.previewRow = _previewRow;

/**
 * The activity a wand's, staff's or scroll's Cast activity really rolls: the
 * first activity of the spell it casts. That is dnd5e's copy cached on the
 * actor (flagged with the Cast activity's relativeUUID, dnd5e.mjs:11419) once
 * the item has been used, else the linked spell itself when its uuid resolves
 * to a loaded spell. The Cast activity carries no dice of its own, so without
 * this an item's gain could never be previewed. Null when neither is found.
 * @param {Actor} actor
 * @param {object} cast  the item's Cast activity
 * @returns {object|null}
 */
function _linkedSpellActivity(actor, cast) {
  const first = (doc) => {
    const acts = doc?.type === "spell" ? doc.system?.activities : null;
    if (!acts) return null;
    return (acts.contents ?? (typeof acts.values === "function" ? [...acts.values()] : Object.values(acts)))[0] ?? null;
  };
  const key = cast?.relativeUUID;
  const cached = key
    ? [...(actor?.items ?? [])].find((i) => (i.getFlag?.("dnd5e", "cachedFor") ?? i.flags?.dnd5e?.cachedFor) === key)
    : null;
  const fromCache = first(cached);
  if (fromCache) return fromCache;
  const uuid = cast?.spell?.uuid;
  return uuid ? first(globalThis.fromUuidSync?.(uuid, { strict: false })) : null;
}
Spellwright.linkedSpellActivity = _linkedSpellActivity;

/**
 * A spell item that only exists as a wand's or staff's cached copy.
 *
 * dnd5e stores the linked spell on the actor flagged with the Cast activity's
 * relativeUUID (dnd5e.mjs:11419) and hides it from its own spellbook on exactly
 * this test (dnd5e.mjs:61755). Without the same filter the wand's spell appears
 * twice in browse mode: once as a spell, once through the item.
 * @param {Item} item
 * @returns {boolean}
 */
function _isCachedSpell(item) {
  return !!(item?.getFlag?.("dnd5e", "cachedFor") ?? item?.flags?.dnd5e?.cachedFor);
}
Spellwright.isCachedSpell = _isCachedSpell;

/** A plain number from a formula string: blank is 0, anything not a number is null. */
function _plainNumber(v) {
  const s = String(v ?? "").trim();
  if (!s) return 0;
  return /^[+-]?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/**
 * consumption.scaling.max as a number: null when blank (dnd5e then has no
 * cap), else evaluated with the activity's roll data the way dnd5e's own
 * window does (simplifyBonus, dnd5e.mjs:15961). The 2024 Wand of Fireballs
 * reads "min(@item.uses.value,3)". A cap that cannot be read counts as 0,
 * which reaches nothing above the item's own level: failing closed.
 * @param {object} activity  the item's Cast activity
 * @returns {number|null}
 */
function _scalingCap(activity) {
  const raw = String(activity?.consumption?.scaling?.max ?? "").trim();
  if (!raw) return null;
  const n = _plainNumber(raw);
  if (n !== null) return n;
  try {
    const simplify = globalThis.dnd5e?.utils?.simplifyBonus;
    if (typeof simplify !== "function") return 0;
    const v = Number(simplify(raw, activity.getRollData?.({ deterministic: true }) ?? {}));
    return Number.isFinite(v) ? v : 0;
  } catch (err) {
    return 0;
  }
}

/**
 * What a Cast activity's own consumption costs, one row per target, for
 * itemReach. Mirrors dnd5e: an "amount" target with no formula adds one per
 * level above (dnd5e.mjs:4496-4517), a "level" target spends a higher slot
 * itself. Item uses and activity uses are counted against what is left;
 * anything else is left for dnd5e to refuse if it falls short.
 * @param {Actor} actor
 * @param {Item} item
 * @param {object} activity
 * @returns {object[]}
 */
function _ownCosts(actor, item, activity) {
  return Array.from(activity?.consumption?.targets ?? []).map((t) => {
    const mode = t?.scaling?.mode ?? "";
    const value = _plainNumber(t?.value);
    const formula = String(t?.scaling?.formula ?? "").trim();
    const scales = mode === "level" || (mode === "amount" && (formula !== "" || value !== 0));
    let perStep = 0;
    if (mode === "amount") perStep = formula ? _plainNumber(formula) : Math.sign(value ?? 0);
    const base = (value === null || perStep === null) ? null : value;
    let available = null;
    if (t?.type === "itemUses") {
      const source = t.target
        ? (actor?.items?.get?.(t.target) ?? [...(actor?.items ?? [])].find((i) => i?.id === t.target))
        : item;
      available = Number(source?.system?.uses?.value);
    } else if (t?.type === "activityUses") {
      available = Number(activity?.uses?.value);
    }
    return { scales, base, perStep: perStep ?? 0, available: Number.isFinite(available) ? available : null };
  });
}
Spellwright.ownCosts = _ownCosts;

/**
 * Every castable entry on an actor, as plain data for buildCatalog.
 * A spell contributes EVERY one of its activities; an item contributes any
 * activity that casts a linked spell.
 *
 * Taking only the first activity of a spell used to swallow the player's whole
 * action: prompt.js builds its entry id from the activity actually being used,
 * so casting the second activity of a spell produced an id no entry matched,
 * and the console - having already cancelled the cast - did nothing at all.
 *
 * @param {Actor} actor
 * @returns {object[]}
 */
function _collectEntries(actor) {
  const out = [];
  for (const item of actor.items) {
    // dnd5e hands back an ActivityCollection; Array.from copes with that, with
    // a plain array, and with the field being absent entirely.
    const activities = Array.from(item.system?.activities?.contents ?? item.system?.activities ?? [])
      // A chris-premades spell carries activities CPR fires itself, such as
      // Magic Missile's per-dart Bolt. Listing them showed the spell several
      // times, and casting one skipped CPR's own flow entirely.
      .filter((a) => !Spellwright.isInternalActivity?.(a));
    if (item.type === "spell") {
      if (_isCachedSpell(item)) continue;
      // Only name the activity when there is more than one to tell apart:
      // an ordinary single-activity spell keeps reading as just its own name.
      const multi = activities.length > 1;
      for (const activity of activities) {
        out.push({
          id: `${item.id}.${activity.id}`, itemId: item.id, activityId: activity.id,
          name: multi && activity.name ? `${item.name}: ${activity.name}` : item.name,
          img: item.img, level: item.system.level ?? 0,
          method: item.system.method ?? "spell", source: "spell",
          // Either the spell's own text says it scales, or the gains table knows
          // it does. The second matters on a chris-premades world, where spells
          // ship with blank descriptions and the first finds nothing.
          scalesText: Spellwright.scalesByDescription(item.system?.description?.value)
            || !!Spellwright.knownToScale?.(item.name, { identifier: item.system?.identifier,
              rules: item.system?.source?.rules }),
          identifier: item.system?.identifier ?? "",
          rules: item.system?.source?.rules ?? "",
          scalingAllowed: true
        });
      }
      continue;
    }
    for (const activity of activities) {
      const linked = activity.spell ?? null;
      if (!linked) continue;
      const level = Number(linked.level) || 0;
      const scalingAllowed = activity.consumption?.scaling?.allowed === true;
      out.push({
        id: `${item.id}.${activity.id}`, itemId: item.id, activityId: activity.id,
        name: activity.name || item.name, img: item.img, level,
        method: "spell", source: "item", itemName: item.name,
        scalesText: Spellwright.scalesByDescription(item.system?.description?.value),
        scalingAllowed,
        // How far the item reaches on its own charges, read live on every
        // render, so a charge spent elsewhere takes its level off the list.
        reach: scalingAllowed ? Spellwright.itemReach({
          level, maxSteps: _scalingCap(activity), targets: _ownCosts(actor, item, activity)
        }) : null
      });
    }
  }
  return out;
}
Spellwright.collectEntries = _collectEntries;

/**
 * One entry built straight from a live activity.
 *
 * The catalog is the normal source of entries. This is the focused console's
 * safety net: if the collector ever fails to list the activity a cast was made
 * with, the focused mode still has something to show and to cast, instead of
 * silently discarding an action the prompt hook has already cancelled.
 *
 * @param {object} activity
 * @returns {object|null}
 */
function _entryFromActivity(activity) {
  if (!activity?.id || !activity.item?.id) return null;
  const item = activity.item;
  const isSpell = item.type === "spell";
  const linked = activity.spell ?? null;
  if (!isSpell && !linked) return null;
  return {
    id: `${item.id}.${activity.id}`, itemId: item.id, activityId: activity.id,
    name: item.name ?? "", img: item.img,
    level: Number(isSpell ? item.system?.level : linked?.level) || 0,
    method: isSpell ? (item.system?.method ?? "spell") : "spell",
    source: isSpell ? "spell" : "item",
    itemName: item.name,
    scalingAllowed: isSpell ? true : activity.consumption?.scaling?.allowed === true,
    upcastable: true
  };
}
Spellwright.entryFromActivity = _entryFromActivity;

/**
 * The average roll of a simple formula: "3d8 + 4" -> 17.5. Terms it cannot
 * read (an unresolved @ref, a function) count as zero. Used only to sort
 * browse mode by how much a slot buys, never for anything rolled.
 * @param {string} formula
 * @returns {number}
 */
function _averageOf(formula) {
  let total = 0;
  for (const m of String(formula ?? "").replace(/\s+/g, "").matchAll(/([+-]?)(?:(\d*)d(\d+)|(\d+))/g)) {
    const sign = m[1] === "-" ? -1 : 1;
    if (m[3]) total += sign * (Number(m[2] || 1) * (Number(m[3]) + 1) / 2);
    else if (m[4]) total += sign * Number(m[4]);
  }
  return total;
}
Spellwright.averageOf = _averageOf;

/**
 * Browse mode's order: the entries that roll more first, by how much the slot
 * adds on average, then the ones whose gain is words ("+2 targets"), by name.
 * @param {object[]} entries  render contexts carrying `weight`
 * @returns {object[]}
 */
function _sortByGain(entries) {
  return [...entries].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0)
    || String(a.name).localeCompare(String(b.name)));
}
Spellwright.sortByGain = _sortByGain;

/**
 * Where to open the console: the spot this player last left it, while that spot
 * is still on screen (a smaller monitor, a resized browser), else Foundry's own
 * placement.
 * @param {object} saved   { left, top }
 * @param {object} screen  { width, height }
 * @returns {object|null}  { left, top } or null
 */
function _restorePosition(saved, screen) {
  const left = Number(saved?.left), top = Number(saved?.top);
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  const w = Number(screen?.width) || 0, h = Number(screen?.height) || 0;
  if (left < 0 || top < 0 || (w && left > w - 120) || (h && top > h - 80)) return null;
  return { left, top };
}
Spellwright.restorePosition = _restorePosition;

let _ConsoleClass = null;

/** Build (once) and return the console class. Safe to call before Foundry is ready. */
function _consoleClass() {
  if (_ConsoleClass) return _ConsoleClass;
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
  _ConsoleClass = class SpellwrightConsole extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "spellwright-console",
    classes: ["spellwright-app"],
    position: { width: 460, height: "auto" },
    window: { title: "SPELLWRIGHT.Title", icon: "sw-icon" },
    actions: {
      cast: SpellwrightConsole.#onCast,
      castBase: SpellwrightConsole.#onCastBase,
      castSlot: SpellwrightConsole.#onCastSlot,
      mute: SpellwrightConsole.#onMute,
      askAgain: SpellwrightConsole.#onAskAgain,
      toggleMode: SpellwrightConsole.#onToggleMode
    }
  };

  static PARTS = { body: { template: "modules/spellwright/templates/console.hbs" } };

  constructor(actor, { activity = null, entryId = null, dialogSkipped = false, fromCast = false } = {}) {
    let saved = null;
    try {
      saved = Spellwright.restorePosition(game.settings.get("spellwright", "consolePosition"),
        { width: globalThis.innerWidth, height: globalThis.innerHeight });
    } catch (err) { saved = null; }
    // The quick question is a short list; browse mode needs the full width.
    super({ position: { ...(saved ?? {}), width: entryId ? 400 : 460 } });
    this.actor = actor;
    this.focusActivity = activity;
    this.focusEntryId = entryId;
    // The prompt fired because dnd5e's dialog had been switched off (midi-qol).
    this.dialogSkipped = dialogSkipped === true;
    // Opened by a cast the prompt hook stopped (not from the right-click menu).
    this.fromCast = fromCast === true;
    this.selectedSlot = null;
    this.selectedEntry = entryId;
    this.searchText = "";
    this.mutedNow = false;
  }

  /** Remember where the player left the window (AppV2 calls this after every move). */
  _onPosition(position) {
    super._onPosition?.(position);
    clearTimeout(this._savePos);
    this._savePos = setTimeout(() => {
      const { left, top } = this.position ?? {};
      if (!Number.isFinite(left) || !Number.isFinite(top)) return;
      game.settings.set("spellwright", "consolePosition", { left: Math.round(left), top: Math.round(top) })
        .catch(() => {});
    }, 400);
  }

  get focused() { return !!this.focusEntryId; }

  /** The actor's name belongs in the title bar, per the approved comp. */
  get title() {
    return game.i18n.format("SPELLWRIGHT.ConsoleTitle", { name: this.actor.name });
  }

  async _prepareContext() {
    const settings = Spellwright.safeSettings();
    const spells = foundry.utils.deepClone(this.actor.system.spells ?? {});
    const raw = Spellwright.collectEntries(this.actor);
    const catalog = Spellwright.buildCatalog(raw, settings);

    const focusEntry = this.focused ? this.#lookupEntry(catalog, this.focusEntryId) : null;
    const slots = this.focused
      ? Spellwright.castableSlots(focusEntry?.level ?? 1, spells)
      : Spellwright.slotRail(spells);

    // Focused mode is reached because a higher slot WOULD change the result, so
    // opening on the base level makes the window's first words "no scaling" and
    // contradict the reason the player is looking at it. Prefer the cheapest
    // slot that actually buys something; fall back to the base when none is
    // free, which is the honest answer rather than a misleading one.
    this.selectedSlot ??= Spellwright.defaultSlotKey(slots, this.focused ? focusEntry?.level : null, !this.focused);
    // Slots left per level, kept between renders: a slot spent or regained while
    // the window is open drains or fills its pip (motion.js).
    const left = new Map(slots.map((s) => [s.key, Number(s.value) || 0]));
    this._slotMoves = Spellwright.slotChanges?.(this._slotsLeft ?? null, left) ?? [];
    this._slotsLeft = left;
    const slot = slots.find((s) => s.key === this.selectedSlot) ?? null;

    const shown = this.focused
      ? (focusEntry ? [focusEntry] : [])
      : Spellwright.entriesForSlot(catalog, slot?.level ?? 0);

    // Build the render contexts first: whether an entry gains anything is only
    // known once its scaled formula has been compared against its base, and
    // browse mode hides the ones that gain nothing. Selection is resolved
    // against the FILTERED list, so it can never point at a hidden row.
    let entries = shown.map((e) => this.#entryContext(e, slot));
    if (!this.focused) entries = Spellwright.sortByGain(Spellwright.upcastableOnly(entries));
    this.selectedEntry = Spellwright.resolveSelection(entries, this.selectedEntry);
    for (const e of entries) e.selected = e.id === this.selectedEntry;

    // Nothing gains at this slot: say which slot would help, and show it on the rail even when it is not owned.
    const help = !this.focused && !entries.length
      ? Spellwright.whereItHelps(slot?.level ?? 0, Spellwright.slotRail(spells), (level) =>
          Spellwright.sortByGain(Spellwright.upcastableOnly(Spellwright.entriesForSlot(catalog, level).map((e) => this.#entryContext(e, { level }))))
            .map((e) => ({ name: e.name, gain: e.changed ? e.formula : e.note })))
      : null;
    const ord = Spellwright.ordinal;
    const helpLine = help ? {
      lead: game.i18n.format("SPELLWRIGHT.HelpLead", { ordinal: ord(slot?.level ?? 0) }),
      line: game.i18n.format("SPELLWRIGHT.HelpAt", { ordinal: ord(help.level),
        list: help.gains.map((g) => (g.gain ? `${g.name} ${g.gain}` : g.name)).join(", ")
          + (help.more ? game.i18n.format("SPELLWRIGHT.HelpMore", { n: help.more }) : "") }),
      tail: !help.have ? game.i18n.format("SPELLWRIGHT.HelpNone", { ordinal: ord(help.level) })
        : !help.left ? game.i18n.format("SPELLWRIGHT.HelpSpent", { ordinal: ord(help.level) }) : ""
    } : null;
    const ghost = help && !help.have ? [{ key: `ghost-${help.level}`, ghost: true, disabled: true, selected: false, label: ord(help.level), pips: [], count: "" }] : [];

    return {
      help: helpLine,
      slots: [...slots.map((s) => ({
        key: s.key, level: s.level, disabled: s.disabled, selected: s.key === this.selectedSlot,
        label: s.type === "pact"
          ? game.i18n.format("SPELLWRIGHT.SlotPact", { ordinal: Spellwright.ordinal(s.level) })
          : Spellwright.ordinal(s.level),
        pips: Array.from({ length: s.max }, (_, i) => i < s.value),
        count: Number(s.value) || 0
      })), ...ghost],
      entries,
      empty: !entries.length,
      headline: this.focused
        ? focusEntry?.name ?? ""
        : game.i18n.format("SPELLWRIGHT.CastableCount", {
            count: entries.length, ordinal: Spellwright.ordinal(slot?.level ?? 0)
          }),
      showDiagnostic: settings.showDiagnostic,
      diagnostic: this.#diagnostic(focusEntry, slot, spells),
      diagnosticIsFine: !this.focused,
      // An item cast its own way spends no slot, so a slot spent while it is
      // selected does not stop it.
      canCast: !!slot && !!this.selectedEntry
        && (!slot.disabled || entries.some((e) => e.selected && e.ownWay)),
      castLabel: game.i18n.format("SPELLWRIGHT.CastAt", { ordinal: Spellwright.ordinal(slot?.level ?? 0) }),
      canToggleMode: this.focused,
      toggleLabel: game.i18n.localize("SPELLWRIGHT.ShowAll"),
      focused: this.focused,
      choices: this.focused && focusEntry ? this.#choices(focusEntry, slots) : null,
      spellName: focusEntry ? this.actor.items.get(focusEntry.itemId)?.name ?? focusEntry.name : "",
      muteLabel: focusEntry ? game.i18n.format("SPELLWRIGHT.DontAsk",
        { spell: this.actor.items.get(focusEntry.itemId)?.name ?? focusEntry.name }) : "",
      mutedNow: this.mutedNow,
      mutedLabel: focusEntry ? game.i18n.format("SPELLWRIGHT.DontAskDone",
        { spell: this.actor.items.get(focusEntry.itemId)?.name ?? focusEntry.name }) : "",
      canMute: this.focused && focusEntry?.source === "spell",
      searchable: !this.focused,
      searchText: this.searchText
    };
  }

  /**
   * The quick question's choices: base, then every slot above it, each saying
   * what it buys. One click on any of them casts. The suggestion is the slot
   * the console would otherwise have opened on.
   * @param {object} entry
   * @param {object[]} slots  castableSlots for this entry
   * @returns {{base: object, up: object[], suggested: string|null}}
   */
  #choices(entry, slots) {
    const activity = this.#previewActivity(entry);
    const at = (level) => {
      const ctx = this.#entryContext(entry, { level });
      return ctx.changed ? ctx.formula : (ctx.note || ctx.formula || ctx.baseFormula || "");
    };
    // Empty for a spell with no dice (Bless): the template then says plainly
    // "Cast at base" rather than inventing a result.
    const baseText = this.#entryContext(entry, { level: entry.level }).baseFormula || "";
    const suggested = Spellwright.defaultSlotKey(slots, entry.level, false);
    const up = slots.filter((s) => s.level > entry.level).map((s) => ({
      key: s.key, level: s.level, hotkey: s.level <= 9 ? String(s.level) : "",
      label: s.type === "pact"
        ? game.i18n.format("SPELLWRIGHT.SlotPact", { ordinal: Spellwright.ordinal(s.level) })
        : Spellwright.ordinal(s.level),
      pips: Array.from({ length: s.max }, (_, i) => i < s.value),
      gain: at(s.level),
      disabled: s.disabled || s.value <= 0,
      suggested: s.key === suggested && s.level > entry.level
    }));
    const baseSlot = slots.find((s) => s.level === entry.level) ?? null;
    return {
      base: { level: entry.level, label: Spellwright.ordinal(entry.level), gain: baseText,
        key: baseSlot?.key ?? "",
        pips: baseSlot?.max ? Array.from({ length: baseSlot.max }, (_, i) => i < baseSlot.value) : [] },
      up,
      suggested: up.find((u) => u.suggested)?.key ?? null,
      hasActivity: !!activity
    };
  }

  /**
   * The entry with this id, falling back to one built from the focused
   * activity when the catalog does not list it. Without the fallback a focused
   * cast the collector missed would find no entry, and #cast would return
   * early on an action the prompt hook has already cancelled.
   */
  #lookupEntry(catalog, id) {
    const found = catalog.find((e) => e.id === id) ?? null;
    if (found || !id || id !== this.focusEntryId) return found;
    const synth = Spellwright.entryFromActivity(this.focusActivity);
    return synth?.id === id ? synth : null;
  }

  #activityFor(entry) {
    if (this.focusActivity && entry.id === this.focusEntryId) return this.focusActivity;
    return this.actor.items.get(entry.itemId)?.system.activities?.get(entry.activityId)
      // Last resort for the focused entry: the activity the cast came from is
      // already in hand, so a lookup miss need not be fatal.
      ?? (entry.id === this.focusEntryId ? this.focusActivity : null)
      ?? null;
  }

  /** What an entry's gain is read from: an item's linked spell, else its own activity. */
  #previewActivity(entry) {
    const activity = this.#activityFor(entry);
    if (entry?.source !== "item") return activity;
    return Spellwright.linkedSpellActivity(this.actor, activity) ?? activity;
  }

  #entryContext(entry, slot) {
    const activity = this.#previewActivity(entry);
    const preview = activity ? Spellwright.previewRow(entry, activity, slot?.level ?? entry.level)
                             : { formulas: [], base: [], changed: false };
    // A spell that adds targets but no dice has nothing to show in the gain
    // column, and "no scaling" would be a lie. Say what it actually gains.
    const targets = !preview.changed && !!activity && Spellwright.scalesTargetCount(activity);
    const slotLevel = slot?.level ?? entry.level;
    // The specific gain for the roughly half of upcastable spells dnd5e does
    // not compute: "+2 targets" beats "scales, not automated". Null for a spell
    // outside the table or under the 2024 rules, where the generic label stays.
    const gain = !preview.changed
      ? (Spellwright.gainAtSlot?.(entry.name, entry.level, slotLevel,
          { rules: entry.rules, identifier: entry.identifier, ordinal: Spellwright.ordinal }) ?? null)
      : null;
    // An item that pays for this level with its own charges is cast its own
    // way, with no slot, so it says what it costs instead. A level it lacks
    // the charges for is not offered at all.
    const ownWay = Spellwright.castsOwnWay(entry, slotLevel);
    const upcastable = entry.upcastable !== false && (!ownWay || Spellwright.itemReaches(entry, slotLevel));
    const charges = ownWay ? entry.reach?.charges?.[slotLevel] ?? null : null;
    return {
      id: entry.id, name: entry.name, selected: entry.id === this.selectedEntry,
      subtitle: ownWay
        ? game.i18n.format(charges === null ? "SPELLWRIGHT.ItemNoSlot"
            : charges === 1 ? "SPELLWRIGHT.ItemCharge" : "SPELLWRIGHT.ItemCharges",
          { item: entry.itemName, count: charges })
        : entry.source === "item"
        ? game.i18n.format("SPELLWRIGHT.FromItem", { item: entry.itemName })
        : Spellwright.ordinal(entry.level),
      ownWay,
      changed: preview.changed && upcastable,
      scalesText: entry.scalesText === true,
      // Says it scales, but dnd5e computes no gain: show the honest label
      // rather than a formula the system cannot produce.
      manualOnly: entry.scalesText === true && !preview.changed,
      // A text-scaling spell cast at its own level is not being upcast, so
      // browse mode hides it there exactly as it hides a dice spell.
      aboveBase: slotLevel > entry.level,
      isItem: entry.source === "item",
      upcastable,
      // ONE note key. There were briefly two in this literal, and the later one
      // silently won, which is why the honest label never rendered.
      //
      // More targets is the specific, useful message when dnd5e knows the
      // target count grows. Otherwise, if the spell's own text says it scales
      // while dnd5e computes no gain - true of roughly half of all upcastable
      // spells - say that plainly rather than show a formula the system
      // cannot produce.
      note: gain ? gain
        : (targets && upcastable) ? game.i18n.localize("SPELLWRIGHT.MoreTargets")
        : (entry.scalesText === true && !preview.changed)
          ? game.i18n.localize("SPELLWRIGHT.ScalesUnautomated") : "",
      formula: _displayFormula(preview.formulas.join(" + "), activity),
      baseFormula: _displayFormula(preview.base.join(" + "), activity),
      // Browse order: dice gains by how much they add on average; a gain in
      // words sorts after every dice gain.
      weight: preview.changed
        ? Math.max(0.01, _averageOf(_displayFormula(preview.formulas.join(" + "), activity))
          - _averageOf(_displayFormula(preview.base.join(" + "), activity)))
        : 0,
      itemId: entry.itemId,
      muted: entry.source === "spell" && !!Spellwright.isMuted?.(this.actor.items.get(entry.itemId)),
      searchKey: String(entry.name ?? "").toLowerCase()
    };
  }

  #diagnostic(entry, slot, spells) {
    if (!entry) return "";
    const activity = this.#activityFor(entry);
    const shown = this.#previewActivity(entry);
    const preview = shown ? Spellwright.previewRow(entry, shown, slot?.level ?? entry.level)
                          : { changed: false };
    const { i18nKey } = Spellwright.classify({
      isSpell: true,
      spellLevel: entry.level,
      // Fail closed, exactly as prompt.js does: anything but an explicit false
      // means dnd5e would have asked. The two must agree or the console
      // explains a prompt with the wrong reason.
      vanillaOffersSlots: activity?.requiresSpellSlot !== false,
      itemCastLocked: entry.source === "item" && entry.scalingAllowed !== true,
      // The prompt fired because midi-qol switched dnd5e's dialog off; say so,
      // rather than "dnd5e offers this one normally", which is what the player
      // just found was not true.
      dialogSkipped: this.dialogSkipped && entry.id === this.focusEntryId,
      hasHigherSlot: Spellwright.hasHigherSlot(entry.level, spells),
      // Same two triggers the prompt uses, so a spell that prompts for target
      // scaling is not then told a higher slot would change nothing.
      wouldChange: preview.changed || (!!shown && Spellwright.scalesTargetCount(shown))
        || !!Spellwright.gainAtSlot?.(entry.name, entry.level, slot?.level ?? entry.level,
          { rules: entry.rules, identifier: entry.identifier })
    });
    return game.i18n.format(i18nKey, { method: entry.method ?? "" });
  }

  /** While open, follow this actor's slots, so one spent elsewhere drains here. */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this._actorHook = Hooks.on("updateActor", (actor, changed) => {
      if (actor !== this.actor && actor?.uuid !== this.actor?.uuid) return;
      if (!changed?.system?.spells) return;
      this.render();
    });
  }

  _onClose(options) {
    super._onClose?.(options);
    // The quick question closed without a cast (Escape, the close button): the
    // prompt hook already cancelled the cast, so say so instead of going quiet.
    // 0.19.3: the Shift tip only the first time on this screen; after that a plain line.
    if (this.fromCast && !this._casting) {
      const name = this.focusActivity?.item?.name ?? "";
      ui.notifications?.info?.(game.i18n.format(Spellwright.cancelNoteKey(), { spell: name }));
    }
    if (this._actorHook !== undefined && this._actorHook !== null) Hooks.off?.("updateActor", this._actorHook);
    this._actorHook = null;
    // Closed without a cast: the rings round the token go quietly (rings.js).
    // A cast keeps them until the spell goes off or is stopped; see #cast.
    if (!this._casting) Spellwright.ringsRelease?.(this);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    // The quick question unrolls as it opens. Once per window: a re-render
    // (Don't ask, a slot spent elsewhere) never replays it.
    if (Spellwright.firstEntrance?.(this) && this.focused) Spellwright.unroll?.(this.element);
    // Only the browse rail selects on click. The quick question's rows cast
    // through their data-action; re-rendering under that click only raced it.
    for (const el of this.element.querySelectorAll(".sw-rail [data-slot]")) {
      el.addEventListener("click", () => {
        const prev = this.element.querySelector(".sw-rail .sw-sel");
        this._glideFrom = prev && prev !== el ? prev.getBoundingClientRect() : null;
        this.selectedSlot = el.dataset.slot; this.render();
      });
    }
    // The marker glides from the level chosen before, and the new label inks in.
    if (this._glideFrom) {
      const sel = this.element.querySelector(".sw-rail .sw-sel");
      if (Spellwright.glide?.(sel, this._glideFrom)) Spellwright.inkIn?.(sel.querySelector(".sw-slot-n"));
      this._glideFrom = null;
    }
    if (this._slotMoves?.length) Spellwright.markSlotChanges?.(this.element, this._slotMoves);
    this._slotMoves = [];
    // The quick question: the highlight follows the row Enter would cast.
    const ladder = this.element.querySelector(".sw-q-list");
    ladder?.addEventListener("focusin", (ev) => {
      const row = ev.target?.closest?.(".sw-q-row");
      if (!row || row.disabled) return;
      const prev = ladder.querySelector(".sw-q-pick");
      if (prev === row) return;
      const from = prev?.getBoundingClientRect?.() ?? null;
      prev?.classList.remove("sw-q-pick");
      row.classList.add("sw-q-pick");
      if (Spellwright.glide?.(row, from)) Spellwright.inkIn?.(row.querySelector(".sw-q-lv"));
    });
    for (const el of this.element.querySelectorAll("[data-entry]")) {
      el.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-action]")) return;
        this.selectedEntry = el.dataset.entry; this.render();
      });
      // The row is a div (it holds the "Ask again" control, and a button may
      // not contain another), so give it a button's keys.
      el.addEventListener("keydown", (ev) => {
        if (ev.target !== el || (ev.key !== "Enter" && ev.key !== " ")) return;
        ev.preventDefault();
        this.selectedEntry = el.dataset.entry; this.render();
      });
    }
    // Browse mode: filter in place, so typing never loses focus to a re-render.
    const search = this.element.querySelector("input[data-search]");
    if (search) {
      const apply = () => {
        this.searchText = search.value;
        const q = search.value.trim().toLowerCase();
        for (const row of this.element.querySelectorAll("[data-entry]")) {
          row.hidden = !!q && !String(row.dataset.search ?? "").includes(q);
        }
      };
      search.addEventListener("input", apply);
      apply();
      if (this.searchText) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
    }
    // The quick question: Enter casts the suggestion, a number key casts that
    // level, B casts at base. Escape is Foundry's own: it closes the window,
    // which cancels the cast.
    if (this.focused) {
      this.element.querySelector("[data-suggested]")?.focus({ preventScroll: true });
      if (!this._keysBound) {
        this._keysBound = true;
        this.element.addEventListener("keydown", (ev) => this.#onKey(ev));
      }
    }
    // Rings of light round the caster's token, one per level chosen or
    // hovered, and the slot pips lit to match (rings.js). Last, so it reads
    // the row the code above has just highlighted.
    Spellwright.ringsAttach?.(this);
  }

  #onKey(ev) {
    if (!this.focused || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.target?.closest?.("input, textarea, select")) return;
    const key = ev.key;
    // 0.19.3: Enter casts the lit row. On a row it is the row's own click (the lit row has the focus); anywhere else in
    // the window that is not a control of its own, it casts the lit row too.
    if (key === "Enter") {
      if (ev.target?.closest?.("button, a, [data-action], [data-entry]")) return;
      const lit = this.element?.querySelector?.(".sw-q-row.sw-q-pick:not([disabled])");
      if (!lit) return;
      ev.preventDefault();
      return lit.click();
    }
    if (key === "b" || key === "B") { ev.preventDefault(); return this.#cast(null); }
    if (/^[1-9]$/.test(key)) {
      const slot = Spellwright.slotRail(this.actor.system.spells ?? {})
        .find((s) => s.level === Number(key) && s.type !== "pact" && s.value > 0)
        ?? Spellwright.slotRail(this.actor.system.spells ?? {}).find((s) => s.level === Number(key) && s.value > 0);
      if (!slot) return;
      ev.preventDefault();
      return this.#castLevel(slot);
    }
  }

  /** One click (or key) on a slot level in the quick question. */
  #castLevel(slot) {
    const entryLevel = Number(this.#currentLevel());
    if (slot.level === entryLevel && this.focused) return this.#cast(null);
    if (slot.level < entryLevel) return;
    this.selectedSlot = slot.key;
    return this.#cast(slot.key);
  }

  #currentLevel() {
    const raw = Spellwright.collectEntries(this.actor);
    const entry = this.#lookupEntry(Spellwright.buildCatalog(raw, Spellwright.safeSettings()), this.selectedEntry);
    return entry?.level ?? 0;
  }

  async #cast(slotKey) {
    // One cast a window. A fast second click (or a held key) lands while the
    // window is still closing on the first, and would cast again on a second
    // slot. Once a cast has started, this window never starts another.
    if (this._casting) return;
    const settings = Spellwright.safeSettings();
    const spells = foundry.utils.deepClone(this.actor.system.spells ?? {});
    const raw = Spellwright.collectEntries(this.actor);
    const entry = this.#lookupEntry(Spellwright.buildCatalog(raw, settings), this.selectedEntry);
    if (!entry) return;
    const activity = this.#activityFor(entry);
    if (!activity) return;
    const slot = Spellwright.slotRail(spells).find((s) => s.key === slotKey);
    // A wand whose own Cast activity reaches this level pays for it with its
    // own charges (dnd5e 5.3's Wand of Fireballs: one per level above 3rd).
    // It is cast the item's own way and spends NO slot; spending one as well
    // made the player pay twice (live checklist 5b, 2026-10-24).
    const ownWay = !!slotKey && !!slot && Spellwright.castsOwnWay(entry, slot.level);
    if (slotKey && (!slot || (slot.value <= 0 && !ownWay))) {
      return ui.notifications.warn(game.i18n.localize("SPELLWRIGHT.Error.NoSlot"));
    }
    // A stale render can still submit a selection that no longer belongs to
    // this slot (see resolveSelection): the visible list and the enabled
    // state of the Cast button are not the safety boundary, this is.
    if (slotKey && entry.level > slot.level) {
      return ui.notifications.warn(game.i18n.localize("SPELLWRIGHT.Error.NoSlot"));
    }
    // Nor for charges: a level the item cannot pay for is never cast, whatever
    // an old render offered. dnd5e would refuse it anyway, after the window
    // had closed on the player.
    if (ownWay && !Spellwright.itemReaches(entry, slot.level)) {
      return ui.notifications.warn(game.i18n.format("SPELLWRIGHT.Error.ItemCannotReach",
        { item: entry.itemName, ordinal: Spellwright.ordinal(slot.level) }));
    }
    this._casting = true;
    // The rings stay round the token at the level picked. They burst when the
    // spell really goes off (rings.js listens for it); whatever else ends this
    // cast, a refusal below or dnd5e's own window being closed, takes them
    // away quietly in the finally. Each cast is awaited for that reason only.
    Spellwright.ringsArm?.(this, { level: slotKey ? slot.level : entry.level, base: entry.level, dialog: !slotKey });
    await this.close();
    try {
      if (ownWay) {
        // The level is named by its spell-level key, never the rail's own key: a
        // pact slot is only standing in for the level here, and nothing spends it.
        return await Spellwright.performCast({
          activity, slotKey: `spell${slot.level}`, slotLevel: slot.level, spellLevel: entry.level,
          halve: false, spendSlot: false, slotValue: 0
        });
      }
      // Casting at base still goes through the module's pending token. Calling
      // activity.use() directly re-entered the preUseActivity hook, whose
      // predicate was still true, so the console reopened and the spell could
      // never be cast at base at all.
      if (!slotKey) {
        const skipped = this.dialogSkipped && entry.id === this.focusEntryId;
        return await Spellwright.performBaseCast({ activity, configure: !skipped });
      }
      const forcing = entry.source === "item" && entry.scalingAllowed !== true && slot.level > entry.level;
      // buildCatalog marks such an entry upcastable: false, but the Cast button
      // is not the safety boundary (see above). Without this the GM's setting
      // could be off and a locked scroll would still be forced from browse mode.
      if (forcing && settings.allowItemForce !== true) {
        return ui.notifications.warn(game.i18n.localize("SPELLWRIGHT.Error.ForceDisabled"));
      }
      const outcome = forcing ? await Spellwright.resolveForce(this.actor, entry, settings) : { proceed: true, halve: false };
      if (!outcome.proceed) return;
      return await Spellwright.performCast({
        activity, slotKey, slotLevel: slot.level, spellLevel: entry.level,
        halve: outcome.halve, spendSlot: forcing || activity.requiresSpellSlot !== true,
        slotValue: slot.value
      });
    } catch (err) {
      // The window has already closed, so a cast that fails here would vanish
      // without a word. Say it in a plain line; the details go to the console.
      console.error("Spellwright | the cast failed", err);
      ui.notifications?.error?.(game.i18n.format("SPELLWRIGHT.Error.CastFailed", { spell: entry.itemName || entry.name || "" }));
      return null;
    } finally {
      Spellwright.ringsRelease?.(this);
    }
  }

  static async #onCast() { return this.#cast(this.selectedSlot); }
  static async #onCastBase() { return this.#cast(null); }
  static async #onCastSlot(event, target) {
    const key = target?.dataset?.slot;
    const slot = Spellwright.slotRail(this.actor.system.spells ?? {}).find((s) => s.key === key);
    if (!slot) return;
    return this.#castLevel(slot);
  }
  static async #onMute() {
    const item = this.actor.items.get(String(this.focusEntryId ?? "").split(".")[0]);
    if (!item) return;
    await Spellwright.setMuted(item, true);
    this.mutedNow = true;
    return this.render();
  }
  static async #onAskAgain(event, target) {
    const item = this.actor.items.get(target?.dataset?.item);
    if (!item) return;
    await Spellwright.setMuted(item, false);
    return this.render();
  }
  static async #onToggleMode() {
    this.focusEntryId = null;
    this.focusActivity = null;
    this.selectedSlot = null;
    this.setPosition({ width: 460 });
    return this.render();
  }
  };
  return _ConsoleClass;
}
Spellwright.consoleClass = _consoleClass;
// Kept as a lazy accessor: reading it builds the class, so nothing touches a
// Foundry namespace merely by loading this file.
Object.defineProperty(Spellwright, "Console", { configurable: true, get: _consoleClass });

/**
 * Open the console for an actor.
 * @param {Actor} actor
 * @param {object} [opts]  { activity, entryId } opens focused mode
 */
async function _openConsole(actor, opts = {}) {
  if (!actor?.isOwner) return ui.notifications.warn(game.i18n.localize("SPELLWRIGHT.Error.NotOwner"));
  // The window has one id, so a second one would silently take the first's
  // place on screen and leave the first's listeners and rings behind. The same
  // window asked for again (a double click on the sheet button, a spell clicked
  // twice) comes to the front instead; a different one closes the old first.
  const open = globalThis.foundry?.applications?.instances?.get?.("spellwright-console");
  if (open && !open._casting) {
    const sameActor = open.actor === actor || (!!actor.uuid && open.actor?.uuid === actor.uuid);
    if (sameActor && (open.focusEntryId ?? null) === (opts.entryId ?? null)) {
      open.bringToFront?.();
      return open;
    }
    try { await open.close(); } catch (err) { console.warn("Spellwright | could not close the open console", err); }
  }
  return new (_consoleClass())(actor, opts).render({ force: true });
}
Spellwright.openConsole = _openConsole;

/**
 * The actor the console key opens: the selected token's character when this
 * user owns it, else the user's own character.
 * @param {object[]} controlled  tokens on the canvas this user controls
 * @param {object|null} own      game.user.character
 * @returns {object|null}
 */
function _consoleActorFor(controlled, own) {
  const picked = (controlled ?? []).map((t) => t?.actor).find((a) => a?.type === "character" && a?.isOwner);
  return picked ?? (own?.isOwner ? own : null);
}
Spellwright.consoleActorFor = _consoleActorFor;

function _openConsoleForMe() {
  const actor = _consoleActorFor(globalThis.canvas?.tokens?.controlled ?? [], game.user?.character ?? null);
  if (!actor) return ui.notifications.warn(game.i18n.localize("SPELLWRIGHT.Error.NoCharacter"));
  return _openConsole(actor);
}
Spellwright.openConsoleForMe = _openConsoleForMe;
})();
