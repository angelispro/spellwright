/**
 * spellwright | motion.js
 * Inked motion: paper and ink, the one feel every Foundry module shares
 * (docs/inked-motion.md in the owner's Game folder, pick B, 2026-11-13).
 *
 * What moves:
 *   the quick question unrolls when it opens (first render only);
 *   the slot marker glides to the chosen level and that level's label inks in;
 *   a slot spent or regained while the console is open drains or fills its pip,
 *   and the slot's count inks in;
 *   a new Spellwright chat card unrolls, its rows ink in, a pen line draws
 *   under the spell name; the gain line on dnd5e's own card inks in.
 *
 * Every animation is a CSS class this file adds. Nothing is added when calm()
 * says so, and the CSS end state of every class is the plain look, so "Off"
 * and prefers-reduced-motion both show the finished state at once. Only
 * transform, translate, opacity, clip-path and a short-lived blur are animated.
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


/** The spec's values, in milliseconds. The CSS carries the same numbers. */
const INK = Object.freeze({
  unroll: 600,
  ink: 550,
  stagger: 250,
  staggerCap: 1200,
  pen: 500,
  penDelay: 550,
  drain: 400,
  glide: 400,
  // A chat card counts as new for this long after it was created.
  freshMs: 4000,
  // Rows on a card start inking in a little after the card begins to unroll.
  rowStart: 300,
  // The count after a pip drains starts as the pip is half empty.
  countDelay: 200
});
Spellwright.INK = INK;

/**
 * The rule itself, with no Foundry in it: motion is off when the player chose
 * Off, or when the system asks for reduced motion. Anything else (including a
 * setting not written yet) is Full, the default.
 * @param {string} setting   "full" | "off"
 * @param {boolean} reduced  prefers-reduced-motion: reduce
 * @returns {boolean} true when nothing should move
 */
function _calmFor(setting, reduced) {
  return setting === "off" || reduced === true;
}
Spellwright.calmFor = _calmFor;

function _prefersReduced() {
  try {
    return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch (err) {
    return false;
  }
}

/**
 * Should this client keep still? One check for both switches. If reading them
 * throws, keep still: a missing animation never costs a player anything.
 * @returns {boolean}
 */
function _calm() {
  try {
    const setting = Spellwright.safeSettings?.().motion;
    // The combat kit's shared switch speaks first; "each" hands back our own setting.
    const kit = globalThis.CombatKit;
    const own = setting !== "off";
    const moving = kit?.motion ? kit.motion(own) : own;
    return _calmFor(moving ? "full" : "off", _prefersReduced());
  } catch (err) {
    return true;
  }
}
Spellwright.calm = _calm;

/**
 * Was this chat message created in the last few seconds, by this client's
 * clock? An old message rendered when the chat log loads is not.
 * @param {object} message  { timestamp }
 * @param {number} [now]
 * @returns {boolean}
 */
function _isFreshMessage(message, now = Date.now()) {
  const ts = Number(message?.timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  const age = now - ts;
  return age < INK.freshMs && age > -INK.freshMs;
}
Spellwright.isFreshMessage = _isFreshMessage;

/** Message ids whose entrance has already played on this client. */
const _played = new Set();

/**
 * Animate this chat card? Only when motion is on, the message is new, and its
 * entrance has not played yet. A card dnd5e or midi-qol re-renders a second
 * later is the same message, so it never plays twice.
 * @param {object} message  { id, timestamp }
 * @param {number} [now]
 * @returns {boolean}
 */
function _shouldAnimateMessage(message, now = Date.now()) {
  if (_calm() || !_isFreshMessage(message, now)) return false;
  const id = message?.id ?? message?._id;
  if (!id || _played.has(id)) return false;
  _played.add(id);
  return true;
}
Spellwright.shouldAnimateMessage = _shouldAnimateMessage;

/** Windows whose entrance has already played. */
const _entered = new WeakSet();

/**
 * True the first time it is asked about a window, never again. ApplicationV2
 * re-renders (Don't ask, a slot spent elsewhere) must not replay the unroll.
 * @param {object} app
 * @returns {boolean}
 */
function _firstEntrance(app) {
  if (!app || (typeof app !== "object" && typeof app !== "function")) return false;
  if (_entered.has(app)) return false;
  _entered.add(app);
  return true;
}
Spellwright.firstEntrance = _firstEntrance;

/**
 * When row i of a card starts inking in: the stagger, with the last row's
 * delay capped so a long card still finishes inside one moment.
 * @param {number} i
 * @param {number} [start]
 * @returns {number} ms
 */
function _rowDelay(i, start = 0) {
  return Math.min(start + Math.max(0, Number(i) || 0) * INK.stagger, INK.staggerCap);
}
Spellwright.rowDelay = _rowDelay;

/**
 * Which slots changed between two renders of the console.
 * @param {Map<string, number>|null} before  slot key to slots left
 * @param {Map<string, number>} after
 * @returns {{key: string, from: number, to: number}[]}
 */
function _slotChanges(before, after) {
  if (!before || !after) return [];
  const out = [];
  for (const [key, to] of after) {
    if (!before.has(key)) continue;
    const from = before.get(key);
    if (Number.isFinite(from) && Number.isFinite(to) && from !== to) out.push({ key, from, to });
  }
  return out;
}
Spellwright.slotChanges = _slotChanges;

/**
 * Play one entrance class on an element, from the start. The class is taken
 * off again once it has finished when `clear` is set, for the ones whose end
 * state is a blur(0) or a clip-path that should not linger.
 * @param {Element} el
 * @param {string} cls
 * @param {object} [opts]
 * @param {number} [opts.delay]  ms, read by the CSS as --sw-delay
 * @param {number} [opts.clearAfter]  ms; remove the class this long after it starts
 * @returns {boolean} whether anything was played
 */
function _play(el, cls, { delay = 0, clearAfter = 0 } = {}) {
  if (!el?.classList || _calm()) return false;
  try {
    if (delay) el.style?.setProperty?.("--sw-delay", `${Math.round(delay)}ms`);
    el.classList.remove(cls);
    void el.offsetWidth;     // restart the animation if it was already on
    el.classList.add(cls);
    if (clearAfter) setTimeout(() => el.classList.remove(cls), clearAfter + delay + 100);
    return true;
  } catch (err) {
    return false;
  }
}
Spellwright.playInk = _play;

/** A card or window arriving. */
function _unroll(el) {
  return _play(el, "sw-unroll", { clearAfter: INK.unroll });
}
Spellwright.unroll = _unroll;

/** A word or line drying in. */
function _inkIn(el, delay = 0) {
  return _play(el, "sw-ink", { delay, clearAfter: INK.ink });
}
Spellwright.inkIn = _inkIn;

/**
 * Glide an element's highlight (its ::before) from where the previous one was.
 * The highlight is moved and sized with transform alone: the element itself
 * never changes size or place.
 * @param {Element} el    the newly chosen row or slot
 * @param {object} from   the previous one's getBoundingClientRect()
 * @returns {boolean}
 */
function _glide(el, from) {
  if (!el?.getBoundingClientRect || !from || _calm()) return false;
  const to = el.getBoundingClientRect();
  if (!to.width || !to.height || !from.width || !from.height) return false;
  const dx = from.left - to.left, dy = from.top - to.top;
  const sx = from.width / to.width, sy = from.height / to.height;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return false;
  el.style?.setProperty?.("--sw-from", `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`);
  return _play(el, "sw-glide");
}
Spellwright.glide = _glide;

/**
 * After a re-render, drain (or fill) the pips of every slot whose count
 * changed, and ink the new count in.
 * @param {Element} root
 * @param {{key: string, from: number, to: number}[]} changes
 * @returns {number} how many pips were animated
 */
function _markSlotChanges(root, changes) {
  if (!root?.querySelectorAll || !changes?.length || _calm()) return 0;
  let n = 0;
  for (const { key, from, to } of changes) {
    const safeKey = String(key).replace(/["\\]/g, "");
    for (const group of root.querySelectorAll(`[data-pips="${safeKey}"]`)) {
      const pips = [...group.querySelectorAll(".sw-pip")];
      const [lo, hi, cls] = to < from ? [to, from, "sw-pip-drain"] : [from, to, "sw-pip-fill"];
      for (let i = lo; i < hi && i < pips.length; i++) {
        if (_play(pips[i], cls, { clearAfter: INK.drain })) n++;
      }
      _inkIn(group.querySelector(".sw-pip-count"), INK.countDelay);
    }
  }
  return n;
}
Spellwright.markSlotChanges = _markSlotChanges;

/**
 * dnd5e.renderChatMessage: a new Spellwright card unrolls, its rows ink in one
 * after another and the pen draws under the spell name. The line Spellwright
 * adds to dnd5e's own card inks in; dnd5e's card itself is left alone.
 *
 * Why not core's renderChatMessageHTML: core calls it from inside
 * ChatMessage#renderHTML, and dnd5e 5.x's override then runs the message
 * type's getHTML, which for a usage card sets .message-content's innerHTML
 * afresh (dnd5e 5.3, dnd5e.mjs:70762-70765). The gain line animated there was
 * thrown away and the new one, already marked as played, never inked in.
 * dnd5e.renderChatMessage fires after that, for every dnd5e message type
 * (dnd5e.mjs:68876), so the element seen here is the one the table sees.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
function _onRenderChatMessage(message, html) {
  try {
    const root = html?.querySelector ? html : html?.[0];
    if (!root?.querySelector) return;
    if (typeof Spellwright.placeGainLine === "function") Spellwright.placeGainLine(message, root);
    const card = root.querySelector(".spellwright-card");
    const line = root.querySelector(".spellwright-gain");
    if (!card && !line) return;
    if (!_shouldAnimateMessage(message)) return;
    if (card) {
      _unroll(card);
      [...card.querySelectorAll(".sw-card-row")].forEach((row, i) => _inkIn(row, _rowDelay(i, INK.rowStart)));
      _play(card.querySelector(".sw-pen"), "sw-pen-draw");
    }
    if (line) _inkIn(line, 0);
  } catch (err) {
    console.error("Spellwright | could not animate the chat card", err);
  }
}
Spellwright._onRenderChatMessage = _onRenderChatMessage;

function _registerMotion() {
  Hooks.on("dnd5e.renderChatMessage", _onRenderChatMessage);
}
Spellwright.registerMotion = _registerMotion;
})();
