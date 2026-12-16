// Combat kit: one shared piece carried by Marshal, Spellwright, Second Throw,
// Crit & Fumble Tables and Ancestral Weapons. Each module ships an identical
// copy as scripts/combat-kit.js (loaded first); the newest version loaded wins
// and the others step aside. Source of truth: ~/Game/docs/combat-kit/combat-kit.js
//
// 1. One motion and sound switch (client, per screen). Each module asks
//    CombatKit.motion(ownSetting) / CombatKit.sound(ownSetting) before it moves
//    or plays anything. "each" (the default) hands the choice back to the module.
//    v6: the hook "combatKitMotion" fires with the new value whenever the switch changes.
// 2. One question at a time per screen. A module opens a timed question through
//    CombatKit.inTurn(open, { deadline, fallback, label }): it waits under the one
//    showing, and if its own deadline passes while waiting it settles with the
//    fallback without ever opening.
// 3. Who we are waiting on. CombatKit.waitStart({...}) / waitEnd(id) keep a list
//    of open timed questions; the hook "combatKitWait" fires on every change.
// 4. CombatKit.clock(dialogElement, { asked, ends }) draws the ink clock on a
//    timed question; the GM sees open waits at the top of the combat tracker they can
//    see in a fight (a popped-out tracker first, else the sidebar's while its tab shows),
//    else on a paper slip at the lower left. waitStart may pass `img` and `asked`.
// 5. The family frame: a card gets class "ck-card" with --ck-acc (K.ACCENT[id]) and
//    K.head({ title, mark, module }) as its header; buttons take "ck-btn" ("ck-main").
//    A ck-btn takes the ink of what it sits on, in Foundry's light and dark themes alike.
(() => {
  const VERSION = 7;
  const have = globalThis.CombatKit;
  if (have && (have.version ?? 0) >= VERSION) return;

  const ORDER = ["the-marshal", "the-second-throw", "crit-fumble-tables", "ancestral-weapons", "spellwright"];
  const KEY = "combat-kit.motion";
  const CHOICES = {
    each: "Each module decides (its own settings)",
    on: "Motion and sound on everywhere",
    still: "No motion, sound on",
    quiet: "No motion, no sound"
  };
  const K = { version: VERSION, ORDER, KEY, CHOICES };

  /** The first active kit module: it alone shows the shared switch on Configure Settings. */
  K.home = () => ORDER.find((id) => globalThis.game?.modules?.get?.(id)?.active) ?? null;

  K.readMotion = () => {
    try { const v = globalThis.localStorage?.getItem(KEY); return v && v in CHOICES ? v : "each"; } catch { return "each"; }
  };
  K.writeMotion = (v) => {
    try { globalThis.localStorage?.setItem(KEY, v in CHOICES ? v : "each"); } catch { /* storage blocked */ }
    // v6: a module that keeps something on the page by the switch (Second Throw's st-calm) hears the change at once.
    try { globalThis.Hooks?.callAll?.("combatKitMotion", K.readMotion()); } catch { /* no Hooks in tests */ }
  };

  /** May this screen move things? `own` is the module's own answer, used when the switch says "each". */
  K.motion = (own = true) => {
    const v = K.readMotion();
    if (v === "on") return true;
    if (v === "still" || v === "quiet") return false;
    return !!own;
  };
  /** May this screen play sounds? */
  K.sound = (own = true) => {
    const v = K.readMotion();
    if (v === "on" || v === "still") return true;
    if (v === "quiet") return false;
    return !!own;
  };

  /** Call from each kit module's init hook. Only the home module registers the visible switch. */
  K.register = (moduleId) => {
    if (K.home() !== moduleId || K._registered) return;
    K._registered = true;
    try {
      game.settings.register(moduleId, "kitMotion", {
        name: "Motion and sound (all combat modules)",
        hint: "One switch for Marshal, Spellwright, Second Throw, Crit & Fumble Tables and Ancestral Weapons on this screen. \"Each module decides\" uses each module's own settings.",
        scope: "client", config: true, type: String, choices: { ...CHOICES },
        default: K.readMotion(),
        onChange: (v) => K.writeMotion(v)
      });
    } catch (err) { console.warn("Combat kit | switch", err); }
    // v5: one window for the at-table switches of all five modules, under the first module's settings.
    try {
      const { ApplicationV2 } = globalThis.foundry?.applications?.api ?? {};
      if (ApplicationV2) {
        class OpenTable extends ApplicationV2 { render() { K.openTable(); return this; } }
        game.settings.registerMenu(moduleId, "kitTable", { name: "At the table (all combat modules)", label: "Open", hint: "The switches you change during a session, for Marshal, Crit & Fumble, Second Throw, Ancestral Weapons and Spellwright, in one window.", icon: "fa-solid fa-dice-d20", type: OpenTable, restricted: true });
      }
    } catch (err) { console.warn("Combat kit | table menu", err); }
  };

  // ---- At the table (owner's pick 1 B, 2026-11-20): one window for the switches a GM changes mid-session ----
  // Grouped by when they matter; a dot in each module's colour says whose switch it is. Setup-only options stay
  // on each module's own settings page. A row whose module is off, or whose setting is missing, is left out.
  K.MOMENTS = [["start", "When a fight starts"], ["turn", "Each turn"], ["roll", "Rolls and questions"], ["after", "When the fight ends"], ["look", "Look and motion"]];
  K.TABLE = [
    ["the-marshal", "autoRoll", "start"], ["the-marshal", "startCheck", "start"], ["the-marshal", "difficulty", "start"],
    ["the-marshal", "turnNotes", "turn"], ["the-marshal", "onDeck", "turn"], ["the-marshal", "digest", "turn"], ["the-marshal", "legres", "turn"],
    ["ancestral-weapons", "auraWhen", "turn"], ["ancestral-weapons", "fxAura", "turn"],
    ["crit-fumble-tables", "applyMode", "roll"], ["crit-fumble-tables", "whoDraws", "roll"], ["crit-fumble-tables", "promptPlayerSaves", "roll"],
    ["the-second-throw", "seconds", "roll"], ["the-second-throw", "showNeeded", "roll"], ["the-second-throw", "gmAlways", "roll"],
    ["spellwright", "promptOnCast", "roll"],
    ["the-marshal", "afterFight", "after"], ["ancestral-weapons", "announce", "after"],
    ["kit", "motion", "look"], ["the-second-throw", "chime", "look"], ["the-second-throw", "banner", "look"]
  ];
  /**
   * The window's sections: for each moment, its rows that exist here. `lookup(module, key)` gives
   * { label, type: "bool"|"choice"|"number", value, choices?, min?, max?, step? } or null. Pure apart from lookup.
   */
  K.tableRows = (lookup, table = K.TABLE) => K.MOMENTS.map(([moment, label]) => ({
    moment, label,
    rows: table.filter((t) => t[2] === moment).map(([m, key]) => { const r = lookup(m, key); return r ? { m, key, ...r } : null; }).filter(Boolean)
  })).filter((sec) => sec.rows.length);
  /** What Foundry knows of a setting, as the window needs it; null when its module is off or it is not registered here. */
  K.tableLookup = (m, key) => {
    if (m === "kit") return { label: "Motion and sound (all five)", type: "choice", value: K.readMotion(), choices: { ...CHOICES } };
    const g = globalThis.game;
    if (!g?.modules?.get?.(m)?.active) return null;
    const cfg = g.settings?.settings?.get?.(`${m}.${key}`);
    if (!cfg) return null;
    if (cfg.scope === "world" && !g.user?.isGM) return null;
    const loc = (v) => { try { return g.i18n?.localize?.(v) ?? v; } catch { return v; } };
    let value; try { value = g.settings.get(m, key); } catch { return null; }
    if (cfg.choices) return { label: loc(cfg.name ?? key), type: "choice", value, choices: Object.fromEntries(Object.entries(cfg.choices).map(([k, v]) => [k, loc(v)])) };
    if (cfg.type === Boolean) return { label: loc(cfg.name ?? key), type: "bool", value: !!value };
    if (cfg.type === Number) return { label: loc(cfg.name ?? key), type: "number", value: Number(value), min: cfg.range?.min, max: cfg.range?.max, step: cfg.range?.step };
    return null;
  };
  /** The window's inside, as HTML. Pure. */
  K.tableHTML = (sections) => {
    const e = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const ctl = (r) => {
      const id = `ck-t-${e(r.m)}-${e(r.key)}`, data = `data-m="${e(r.m)}" data-key="${e(r.key)}"`;
      if (r.type === "bool") return `<input type="checkbox" class="ck-tog" id="${id}" ${data}${r.value ? " checked" : ""}>`;
      if (r.type === "number") return `<input type="number" id="${id}" ${data} value="${e(r.value)}"${r.min !== undefined ? ` min="${e(r.min)}"` : ""}${r.max !== undefined ? ` max="${e(r.max)}"` : ""}${r.step ? ` step="${e(r.step)}"` : ""}>`;
      return `<select id="${id}" ${data}>${Object.entries(r.choices ?? {}).map(([k, v]) => `<option value="${e(k)}"${String(k) === String(r.value) ? " selected" : ""}>${e(v)}</option>`).join("")}</select>`;
    };
    const dot = (m) => `<span class="ck-dot" style="background:${e(K.ACCENT[m] ?? "#8a5a14")}" title="${e(K.NAMES[m] ?? "All five")}"></span>`;
    return `<div class="ck-table ck-card" style="--ck-acc:#8a5a14">${sections.map((sec) => `<h4>${e(sec.label)}</h4>`
      + sec.rows.map((r) => `<div class="ck-trow">${dot(r.m)}<label for="ck-t-${e(r.m)}-${e(r.key)}">${e(r.label)}</label>${ctl(r)}</div>`).join("")).join("")}`
      + `<p class="ck-tfoot">Setup options stay on each module's own settings page.</p></div>`;
  };
  K.NAMES = { "the-marshal": "Marshal", "crit-fumble-tables": "Crit & Fumble", "the-second-throw": "Second Throw", "ancestral-weapons": "Ancestral Weapons", "spellwright": "Spellwright" };
  /** Save one control's change: the shared motion switch here, any other into its module's setting. */
  K.tableSave = async (m, key, raw) => {
    if (m === "kit") { K.writeMotion(raw); try { const home = K.home(); if (home) await globalThis.game.settings.set(home, "kitMotion", raw); } catch { /* fine */ } return; }
    const cfg = globalThis.game.settings.settings.get(`${m}.${key}`);
    const value = cfg?.type === Boolean ? !!raw : cfg?.type === Number ? Number(raw) : raw;
    await globalThis.game.settings.set(m, key, value);
  };
  /** The window itself, made on first use (ApplicationV2 exists only once Foundry is up). */
  K.tableClass = () => {
    if (K._TableApp) return K._TableApp;
    const { ApplicationV2 } = globalThis.foundry.applications.api;
    K._TableApp = class CombatKitTable extends ApplicationV2 {
      static DEFAULT_OPTIONS = { id: "combat-kit-table", classes: ["combat-kit-table"], window: { title: "At the table", icon: "fa-solid fa-dice-d20", resizable: true }, position: { width: 400, height: "auto" } };
      async _renderHTML() { return K.tableHTML(K.tableRows(K.tableLookup)); }
      _replaceHTML(result, content) {
        content.innerHTML = result;
        content.querySelectorAll("[data-m][data-key]").forEach((el) => el.addEventListener("change", () => {
          K.tableSave(el.dataset.m, el.dataset.key, el.type === "checkbox" ? el.checked : el.value).catch((err) => console.warn("Combat kit | table", err));
        }));
      }
    };
    return K._TableApp;
  };
  K.openTable = () => { K.css(); const C = K.tableClass(); return (globalThis.foundry.applications.instances.get("combat-kit-table") ?? new C()).render({ force: true }); };

  // ---- One question at a time ----
  K.waiting = [];
  K.current = null;
  K.changed = () => {
    try { globalThis.Hooks?.callAll?.("combatKitQueue", { showing: K.current?.label ?? null, waiting: K.waiting.map((j) => j.label) }); } catch { /* no Hooks in tests */ }
  };
  /**
   * Open a question when the screen is free. `open` returns a promise that settles when the
   * question closes; inTurn settles with its value. `deadline` (ms timestamp): give up while
   * still waiting and settle with `fallback`.
   */
  K.inTurn = (open, { deadline = null, fallback = null, label = "" } = {}) => new Promise((resolve) => {
    const job = { open, deadline, fallback, label, resolve, timer: null };
    if (deadline) {
      job.timer = setTimeout(() => {
        const i = K.waiting.indexOf(job);
        if (i < 0) return;
        K.waiting.splice(i, 1);
        resolve(fallback);
        K.changed();
      }, Math.max(0, deadline - Date.now()));
    }
    K.waiting.push(job);
    K.next();
  });
  K.next = () => {
    if (K.current || !K.waiting.length) return;
    const job = K.waiting.shift();
    clearTimeout(job.timer);
    K.current = job;
    K.changed();
    Promise.resolve()
      .then(() => job.open())
      .then((v) => job.resolve(v), (err) => { console.error("Combat kit | question", err); job.resolve(job.fallback); })
      .finally(() => { K.current = null; K.changed(); K.next(); });
  };
  /** How many questions wait under the one showing. */
  K.queued = () => K.waiting.length;

  // ---- Who we are waiting on ----
  K.waits = new Map();
  K.waitChanged = () => {
    try { globalThis.Hooks?.callAll?.("combatKitWait", [...K.waits.values()]); } catch { /* tests */ }
  };
  /** { id, module, who, what, ends (ms timestamp), skip: () => void } */
  K.waitStart = (w) => { if (!w?.id) return; K.waits.set(w.id, { ...w }); K.waitChanged(); K.drawChip(); };
  K.waitEnd = (id) => { if (K.waits.delete(id)) K.waitChanged(); K.drawChip(); };

  // ---- One clock for every timed question, the waits, and the family frame ----
  K.LATE_MS = 10000;
  K.css = () => {
    const doc = globalThis.document;
    if (!doc?.head) return;
    if (doc.getElementById("combat-kit-css")?.dataset.v === String(VERSION)) return;
    doc.getElementById("combat-kit-css")?.remove();
    const style = doc.createElement("style");
    style.id = "combat-kit-css";
    style.dataset.v = String(VERSION);
    style.textContent = [
      // The ink clock (owner's pick, round 2: A): a brush stroke that dries back from the right.
      // Transform only, as the Inked motion rule asks. Ink is the text colour, so it reads on light and dark windows.
      ".ck-clock{position:relative;height:5px;margin:0 0 6px;flex:none}",
      ".ck-clock::before{content:'';position:absolute;left:0;right:0;top:2px;height:1px;background:currentColor;opacity:.15}",
      ".ck-clock>i{position:absolute;inset:0;background:currentColor;opacity:.8;border-radius:1px 3px 3px 1px;transform-origin:left center;transition:transform .25s linear;-webkit-mask-image:linear-gradient(90deg,#000 0,#000 calc(100% - 8px),rgba(0,0,0,.35) calc(100% - 3px),transparent);mask-image:linear-gradient(90deg,#000 0,#000 calc(100% - 8px),rgba(0,0,0,.35) calc(100% - 3px),transparent)}",
      ".ck-clock.ck-late>i{background:#b3372c;opacity:1}",
      ".ck-secs{margin-left:auto;font-variant-numeric:tabular-nums;opacity:.75;font-weight:400;padding:0 6px}",
      "@media (prefers-reduced-motion: reduce){.ck-clock>i{transition:none}}",
      // Who the table waits on (owner's pick, round 2: B with C): the combat tracker in a fight, a paper slip otherwise.
      ".ck-waits{display:flex;flex-direction:column;gap:3px;margin:4px 6px;font-size:12px}",
      ".ck-wait{display:flex;gap:6px;align-items:center;background:rgba(201,162,39,.16);border:1px solid rgba(201,162,39,.45);border-radius:4px;padding:3px 6px}",
      ".ck-wait.ck-late{background:rgba(179,55,44,.18);border-color:rgba(179,55,44,.55)}",
      ".ck-wait img,.ck-wait .ck-av{width:22px;height:22px;border-radius:50%;object-fit:cover;border:1px solid #c9a227;flex:none;background:#46505c}",
      ".ck-wait .ck-what{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".ck-wait .ck-who{all:unset;display:flex;gap:6px;align-items:center;flex:1;min-width:0}",
      ".ck-wait.ck-group{flex-wrap:wrap;border-left:2px solid #c9a227}",
      ".combat-kit-table .window-content{padding:0;background:#f1ede2;color:#22201b}",
      ".ck-table{padding:8px 12px 10px;display:flex;flex-direction:column;gap:3px;border-radius:0}",
      ".ck-table h4{margin:6px 0 1px;font-variant:small-caps;letter-spacing:.05em;font-size:13px;border-bottom:1px solid rgba(34,32,27,.18);padding-bottom:2px;color:#22201b}",
      ".ck-trow{display:flex;align-items:center;gap:8px;min-height:24px}",
      ".ck-trow label{flex:1;min-width:0;font-size:13px;color:#22201b}",
      ".ck-trow select,.ck-trow input[type=number]{width:auto;max-width:11rem;font-size:12px;height:22px;background:rgba(255,255,255,.55);color:#22201b;border:1px solid rgba(34,32,27,.35)}",
      ".ck-trow input[type=number]{width:4.5rem}",
      ".ck-dot{width:8px;height:8px;border-radius:50%;flex:none}",
      ".ck-trow input.ck-tog{--checkbox-size:16px;margin:0;flex:none}",
      ".ck-tfoot{margin:6px 0 0;font-size:11.5px;color:#6a6253}",
      ".ck-wait.ck-group .ck-names{flex-basis:100%;font-size:11.5px;opacity:.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".ck-wait.ck-group .ck-clock{flex-basis:100%}",
      ".ck-wait button.ck-who{cursor:pointer;text-decoration:none}",
      ".ck-wait button.ck-who:hover .ck-what{text-decoration:underline}",
      ".ck-wait button.ck-who:focus-visible{outline:2px solid #c9a227;outline-offset:1px}",
      ".ck-wait .ck-s{font-variant-numeric:tabular-nums;color:#c9a227;font-weight:600}",
      ".ck-wait.ck-late .ck-s{color:#e0705f}",
      ".ck-wait button{all:unset;cursor:pointer;text-decoration:underline;font-size:12px;padding:0 2px}",
      ".ck-wait button:focus-visible{outline:2px solid #c9a227}",
      "#combat-kit-wait{position:fixed;left:16px;bottom:190px;z-index:100;width:240px;background:#f1ede2;color:#22201b;border:1px solid #cfc6b2;border-radius:5px;box-shadow:0 2px 10px rgba(0,0,0,.4);padding:6px 8px;font-size:12.5px}",
      "#combat-kit-wait .ck-slip-h{font-variant:small-caps;letter-spacing:.06em;color:#6a6253;font-size:11.5px;margin-bottom:2px}",
      "#combat-kit-wait .ck-wait{background:none;border:0;padding:2px 0;flex-wrap:wrap}",
      "#combat-kit-wait .ck-wait .ck-clock{flex-basis:100%;margin:1px 0 2px;color:#2a2016}",
      "#combat-kit-wait .ck-wait .ck-s{color:#7a5c14}",
      // The family frame (owner's pick, round 2: A with B): an accent rule on top, a wax seal, the title in small caps,
      // the module's name on the right, quiet outline buttons. Each module sets --ck-acc on its card.
      ".ck-card{border-top:3px solid var(--ck-acc,#8a5a14) !important;border-radius:4px}",
      ".ck-head{display:flex;align-items:center;gap:7px;padding:0 0 4px;margin:0 0 5px;border-bottom:1px solid color-mix(in srgb,currentColor 18%,transparent)}",
      ".ck-seal{width:22px;height:22px;border-radius:50%;background:var(--ck-acc,#8a5a14);color:#fff7e6;display:grid;place-items:center;font-size:11px;flex:none;box-shadow:inset 0 0 0 2px rgba(255,255,255,.22),0 1px 1px rgba(0,0,0,.3)}",
      ".ck-title{font-variant:small-caps;letter-spacing:.03em;font-weight:700;min-width:0}",
      ".ck-mod{margin-left:auto;font-variant:small-caps;letter-spacing:.08em;font-size:.82em;opacity:.65;white-space:nowrap}",
      ".ck-card button.ck-btn,.ck-btn{background:transparent;border:1px solid color-mix(in srgb,currentColor 45%,transparent);border-radius:3px;text-transform:none;font-weight:400;line-height:1.6;padding:0 8px}",
      ".ck-card button.ck-btn.ck-main,.ck-btn.ck-main{border-color:var(--ck-acc,#8a5a14);color:var(--ck-acc,#8a5a14);font-weight:600}",
      ".ck-card button.ck-btn:hover,.ck-btn:hover{background:color-mix(in srgb,var(--ck-acc,#8a5a14) 10%,transparent)}",
      // v6: Foundry's dark theme puts light text in --button-text-color on every button, and a skin such as Set Dresser
      // colours window buttons from that variable over our own colours, which washed these out on paper. Here a button
      // hands the variable the ink of what it sits on, so it reads on paper and on a dark surface alike.
      ".ck-btn,.ck-wait button{--button-text-color:currentColor !important;--button-hover-text-color:currentColor !important}"
    ].join("\n");
    doc.head.appendChild(style);
  };
  /** The family card header, as HTML. `mark` is a short glyph for the seal. Pure. */
  K.head = ({ title = "", mark = "", module = "" } = {}) => {
    const e = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    return `<div class="ck-head">${mark ? `<span class="ck-seal" aria-hidden="true">${e(mark)}</span>` : ""}<span class="ck-title">${e(title)}</span>${module ? `<span class="ck-mod">${e(module)}</span>` : ""}</div>`;
  };
  /** Accent colours for each kit module's cards. */
  K.ACCENT = { "the-marshal": "#2f4a66", "crit-fumble-tables": "#a3461c", "the-second-throw": "#8a6a12", "ancestral-weapons": "#4f7a5a", "spellwright": "#5b3f7a" };
  try { globalThis.Hooks?.once?.("ready", () => K.css()); } catch { /* tests */ }
  /** Seconds left, rounded up, never below 0. Pure. */
  K.secondsLeft = (ends, now = Date.now()) => Math.max(0, Math.ceil((Number(ends) - now) / 1000));
  /** Share of the bar still full, 0..1. Pure. */
  K.fullness = (asked, ends, now = Date.now()) => {
    const total = Number(ends) - Number(asked);
    if (!(total > 0)) return 0;
    return Math.min(1, Math.max(0, (Number(ends) - now) / total));
  };
  /**
   * Put the draining bar at the top of a question. `root` is the dialog's element;
   * the bar goes first in its content, the seconds into its title. Returns a stop function.
   */
  K.clock = (root, { asked = Date.now(), ends } = {}) => {
    if (!root?.querySelector || !ends) return () => {};
    K.css();
    const doc = root.ownerDocument ?? globalThis.document;
    const content = root.querySelector(".window-content") ?? root;
    content.querySelector(":scope > .ck-clock")?.remove();
    const bar = doc.createElement("div");
    bar.className = "ck-clock";
    const fill = doc.createElement("i");
    bar.appendChild(fill);
    content.prepend(bar);
    const title = root.querySelector(".window-header .window-title") ?? root.querySelector(".window-title");
    let secs = null;
    if (title) {
      secs = doc.createElement("span");
      secs.className = "ck-secs";
      title.insertAdjacentElement("afterend", secs);
    }
    const tick = () => {
      const now = Date.now();
      fill.style.transform = `scaleX(${K.fullness(asked, ends, now).toFixed(4)})`;
      bar.classList.toggle("ck-late", ends - now < K.LATE_MS);
      if (secs) secs.textContent = `${K.secondsLeft(ends, now)} s`;
      if (now >= ends || !root.isConnected) stop();
    };
    const timer = setInterval(tick, K.motion(true) ? 250 : 1000);
    const stop = () => clearInterval(timer);
    tick();
    return stop;
  };

  /** The text for one wait. Pure. */
  K.chipText = (w) => `${w.who || "A player"}: ${w.what || "a question"}`;
  K._chipTimer = null;
  /** One wait as an element: portrait, who and what, seconds, Skip; the slip adds an ink clock. */
  K.waitEl = (doc, w, now, { clock = false } = {}) => {
    const row = doc.createElement("div");
    row.className = "ck-wait";
    const left = w.ends ? K.secondsLeft(w.ends, now) : null;
    row.classList.toggle("ck-late", left !== null && left * 1000 < K.LATE_MS);
    // v4: a wait that names its creature's token finds it on the map: the portrait and words pan there and ping.
    const who = doc.createElement(w.token ? "button" : "span");
    who.className = "ck-who";
    if (w.token) { who.type = "button"; who.title = "Show on the map"; who.addEventListener("click", () => K.findToken(w.token)); }
    if (w.img) { const img = doc.createElement("img"); img.src = w.img; img.alt = ""; who.appendChild(img); }
    else { const av = doc.createElement("span"); av.className = "ck-av"; who.appendChild(av); }
    const text = doc.createElement("span"); text.className = "ck-what"; text.textContent = K.chipText(w); text.title = text.textContent; who.appendChild(text);
    row.appendChild(who);
    if (left !== null) { const b = doc.createElement("span"); b.className = "ck-s"; b.textContent = `${left} s`; row.appendChild(b); }
    if (typeof w.skip === "function") {
      const skip = doc.createElement("button");
      skip.type = "button"; skip.textContent = "Skip";
      skip.addEventListener("click", () => { try { w.skip(); } catch (err) { console.warn("Combat kit | skip", err); } K.waitEnd(w.id); });
      row.appendChild(skip);
    }
    if (clock && w.ends) {
      const bar = doc.createElement("div"); bar.className = "ck-clock"; bar.classList.toggle("ck-late", left * 1000 < K.LATE_MS);
      const fill = doc.createElement("i"); fill.style.transform = `scaleX(${K.fullness(w.asked ?? (w.ends - 30000), w.ends, now).toFixed(4)})`;
      bar.appendChild(fill); row.appendChild(bar);
    }
    return row;
  };
  /**
   * Pan to a token by its uuid and ping it, on this screen only. A token on another scene, or one gone, says so
   * in a notice instead. Motion off: the view jumps.
   */
  K.findToken = (uuid) => {
    try {
      const doc = globalThis.fromUuidSync?.(uuid);
      const canvas = globalThis.canvas;
      const t = doc?.object;
      if (!t || doc.parent?.id !== canvas?.scene?.id) { globalThis.ui?.notifications?.info?.("That creature is not on this scene."); return false; }
      canvas.animatePan?.({ x: t.center.x, y: t.center.y, duration: K.motion(true) ? 250 : 0 });
      canvas.ping?.(t.center);
      return true;
    } catch (err) { console.warn("Combat kit | find token", err); return false; }
  };
  /**
   * v5 (owner's pick 2 B): waits that share a `group` (one spell's saves, one volley) become one row with Skip all.
   * Returns, in first-seen order, single waits and { group, label, waits } for a group of two or more. Pure.
   */
  K.waitGroups = (waits) => {
    const out = [], seen = new Map();
    for (const w of waits ?? []) {
      if (!w?.group) { out.push(w); continue; }
      let g = seen.get(w.group);
      if (!g) { g = { group: w.group, label: w.groupLabel || w.what || "", waits: [] }; seen.set(w.group, g); out.push(g); }
      g.waits.push(w);
    }
    return out.map((x) => (x?.waits && x.waits.length === 1 ? x.waits[0] : x));
  };
  /** One row for a group of waits: "Fireball: 3 waiting", the names under it, the latest end, and Skip all. */
  K.groupEl = (doc, g, now, { clock = false } = {}) => {
    const row = doc.createElement("div");
    row.className = "ck-wait ck-group";
    const ends = Math.max(...g.waits.map((w) => Number(w.ends) || 0));
    const left = ends ? K.secondsLeft(ends, now) : null;
    row.classList.toggle("ck-late", left !== null && left * 1000 < K.LATE_MS);
    const text = doc.createElement("span"); text.className = "ck-what";
    const b = doc.createElement("b"); b.textContent = g.label || "Questions";
    text.append(b, doc.createTextNode(`: ${g.waits.length} waiting`));
    text.title = text.textContent;
    row.appendChild(text);
    if (left !== null) { const s = doc.createElement("span"); s.className = "ck-s"; s.textContent = `${left} s`; row.appendChild(s); }
    const skips = g.waits.filter((w) => typeof w.skip === "function");
    if (skips.length) {
      const all = doc.createElement("button");
      all.type = "button"; all.textContent = "Skip all";
      all.addEventListener("click", () => { for (const w of skips) { try { w.skip(); } catch (err) { console.warn("Combat kit | skip", err); } K.waits.delete(w.id); } K.waitChanged(); K.drawChip(); });
      row.appendChild(all);
    }
    const names = doc.createElement("div"); names.className = "ck-names";
    names.textContent = [...new Set(g.waits.map((w) => w.who).filter(Boolean))].join(", ");
    names.title = names.textContent; // kit 7: the list is cut with "..." when long; hovering shows it whole
    row.appendChild(names);
    if (clock && ends) {
      const bar = doc.createElement("div"); bar.className = "ck-clock"; bar.classList.toggle("ck-late", left * 1000 < K.LATE_MS);
      const asked = Math.min(...g.waits.map((w) => Number(w.asked) || (Number(w.ends) - 30000)));
      const fill = doc.createElement("i"); fill.style.transform = `scaleX(${K.fullness(asked, ends, now).toFixed(4)})`;
      bar.appendChild(fill); row.appendChild(bar);
    }
    return row;
  };
  /**
   * Where the waits go (v6): during a started fight, the tracker the GM can see: a popped-out tracker first
   * ("popout"), else the sidebar's while the Combat tab shows ("tracker"); otherwise the paper slip ("slip").
   * `seen` is { popout, sidebar }, whether each is on screen; a bare true, as v5 passed, means the sidebar. Pure.
   */
  K.waitPlace = (combatStarted, seen = {}) => {
    if (!combatStarted) return "slip";
    const s = seen && typeof seen === "object" ? seen : { sidebar: !!seen };
    return s.popout ? "popout" : s.sidebar ? "tracker" : "slip";
  };
  /** The tracker lists a GM can see now: the popout's while open and not minimised, the sidebar's while its tab shows. */
  K.trackerLists = () => {
    const ui = globalThis.ui;
    const listOf = (el) => el?.querySelector?.(".combat-tracker, ol, .directory-list") ?? null;
    const pop = ui?.combat?.popout ?? ui?.sidebar?.popouts?.combat ?? null;
    const popout = pop?.rendered && !pop.minimized ? listOf(pop.element) : null;
    const tabShows = ui?.sidebar?.tabGroups?.primary === "combat" && ui?.sidebar?.expanded !== false;
    const sidebar = tabShows ? listOf(ui?.combat?.element ?? globalThis.document?.getElementById?.("combat")) : null;
    return { popout, sidebar };
  };
  /** Draw (or clear) the GM's waits. A GM's own question is left out. */
  K.drawChip = () => {
    const doc = globalThis.document;
    const user = globalThis.game?.user;
    if (!doc?.body || !user?.isGM) return;
    K.css();
    const now = Date.now();
    for (const [id, w] of K.waits) if (w.ends && w.ends <= now) K.waits.delete(id);
    const shown = [...K.waits.values()].filter((w) => w.who !== user.name);
    const lists = K.trackerLists();
    const place = K.waitPlace(!!globalThis.game?.combat?.started, { popout: !!lists.popout, sidebar: !!lists.sidebar });
    const list = place === "popout" ? lists.popout : lists.sidebar;
    doc.querySelectorAll(".ck-waits").forEach((el) => el.remove());
    doc.getElementById("combat-kit-wait")?.remove();
    if (!shown.length) { clearInterval(K._chipTimer); K._chipTimer = null; return; }
    if (place !== "slip") {
      const box = doc.createElement("div");
      box.className = "ck-waits"; box.setAttribute("aria-live", "polite");
      box.replaceChildren(...K.waitGroups(shown).map((w) => (w.waits ? K.groupEl(doc, w, now) : K.waitEl(doc, w, now))));
      list.insertAdjacentElement("beforebegin", box);
    } else {
      const box = doc.createElement("div");
      box.id = "combat-kit-wait"; box.setAttribute("aria-live", "polite");
      const h = doc.createElement("div"); h.className = "ck-slip-h"; h.textContent = "Waiting on";
      box.replaceChildren(h, ...K.waitGroups(shown).map((w) => (w.waits ? K.groupEl(doc, w, now, { clock: true }) : K.waitEl(doc, w, now, { clock: true }))));
      doc.body.appendChild(box);
    }
    if (!K._chipTimer) K._chipTimer = setInterval(() => K.drawChip(), 1000);
  };
  // The tracker redraws itself often; put the waits back each time. v6: and move them when the GM changes the
  // sidebar tab, folds the sidebar, or opens or closes the popped-out tracker, or a fight starts or ends.
  K.REPLACE_HOOKS = ["renderCombatTracker", "closeCombatTracker", "changeSidebarTab", "collapseSidebar", "updateCombat", "deleteCombat"];
  try { for (const h of K.REPLACE_HOOKS) globalThis.Hooks?.on?.(h, () => { if (K.waits.size) setTimeout(() => K.drawChip(), 0); }); } catch { /* tests */ }

  globalThis.CombatKit = K;
})();
