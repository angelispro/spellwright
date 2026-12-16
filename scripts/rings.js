/**
 * spellwright | rings.js
 * The upcast moment. With Motion on it is the Orrery (0.20.0, look A from
 * docs/hero-fx/spellwright-looks.html, drawn by scripts/fx/live; see the
 * Orrery section below). The rising rings (idea 6 look A, 2026-11-21) are
 * what Motion off shows, and what stands in when the Orrery cannot load.
 * This file keeps the bookkeeping both share.
 *
 * While the upcast question or the console is open, rings of light sit round
 * the caster's token: one ring per slot level chosen or hovered. A higher
 * level lights the next ring outward, a lower one dims it, and the slot pips
 * in the window light to match. Only the caster's own screen draws this part:
 * the choice is not announced before the spell goes off.
 *
 * When the spell is really cast (dnd5e.postUseActivity, under a cast this
 * module started), the rings collapse inward and burst out as one ring of
 * light with a short glow. That part goes to every client, and each one draws
 * it only if it can see the token. Anything else that ends the choice (the
 * window closed, a cast that was stopped) fades the rings out quietly.
 *
 * Rules kept here (docs/motion-build-brief-2026-11.md): PIXI on
 * canvas.app.ticker, never on a token the viewer cannot see, the rings follow
 * the token, every PIXI object is destroyed when the moment ends and on
 * canvasTearDown, the burst lasts one second, and nothing a cast waits on is
 * ever held up: every entry point here is synchronous and catches its own
 * errors. With motion off the rings appear at their level at once and go at
 * once, with no burst.
 *
 * Colour: the module has no colours per spell school, so every spell uses
 * the module's violet.
 */
globalThis.Spellwright ??= {};

/* spellwright: scoped */
// Everything below runs inside an IIFE so this file declares NOTHING in
// the global scope (see settings.js for the collision that rule came from).
// PIXI and canvas are read through globalThis, never as bare names.
(() => {


const SOCKET = "module.spellwright";

/** Sizes are in token radii, times in milliseconds. */
const RING = Object.freeze({
  color: 0xb080ff,     // the module's violet, as light
  white: 0xfff6e1,
  inner: 1.15,         // where the rings collapse to and the burst starts
  gap: 0.42,           // between one ring and the next
  reach: 2.3,          // the outermost ring never sits further than inner + reach
  rise: 0.5,           // a ring lighting up travels this share of a gap outward
  maxLevel: 9,
  step: 300,           // lighting or dimming one ring
  stepMore: 170,       // each further ring in the same move
  stepCap: 900,
  fadeOut: 250,        // going quietly
  collapse: 300,       // the rings fall inward
  ringsGone: [200, 350],
  burst: [300, 1000],  // one ring of light runs outward
  burstReach: 3.55,
  glow: [200, 900],
  glowRadius: 2.7,
  glowAlpha: 0.7,
  total: 1000,
  appear: 100,         // on another screen the rings are first seen as they collapse
  thinFrom: 2,         // this many bursts already playing: the next is only its one ring
  maxBursts: 4,        // and past this many it is skipped
  holdMs: 120000,      // a cast that never reports back gives its rings up after this
  demoHold: 600,
  soft: 6,             // faint strokes that make up a ring's glow
  softAlpha: 0.06,
  pipStagger: 60,
  pipCap: 480
});
Spellwright.RING = RING;

const clamp = (x) => Math.min(1, Math.max(0, x));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const easeOut = (t) => 1 - Math.pow(1 - clamp(t), 3);
const easeIn = (t) => Math.pow(clamp(t), 3);
const levelOf = (v) => Math.min(RING.maxLevel, Math.max(0, Math.round(Number(v) || 0)));

/** The clock every timeline here reads. Tests replace it. */
Spellwright._ringsNow = () => globalThis.performance.now();
const _now = () => Spellwright._ringsNow();

/* ------------------------------------------------------------------ maths */

/**
 * The space between rings, in token radii. Five levels or fewer use the full
 * gap; more levels share the same reach, so nine rings are no wider than five.
 * @param {number} top  the highest level the window offers
 */
function _gap(top) {
  return Math.min(RING.gap, RING.reach / Math.max(1, Number(top) || 1));
}
Spellwright.ringGap = _gap;

/**
 * Where ring k rests (k is 1 for the innermost), in pixels.
 * @param {number} k
 * @param {number} r    the token's radius in pixels
 * @param {number} top  the highest level the window offers
 */
function _radius(k, r, top) {
  return r * (RING.inner + k * _gap(top));
}
Spellwright.ringRadius = _radius;

/** How lit ring k is while the charge stands at level L (L may be between levels). */
function _alpha(L, k) {
  return clamp(L - (k - 1));
}
Spellwright.ringAlpha = _alpha;

/** How long a move between two levels takes: one step, a little more per extra ring, capped. */
function _moveMs(from, to) {
  const d = Math.abs((Number(to) || 0) - (Number(from) || 0));
  if (d <= 0) return 0;
  return Math.min(RING.stepCap, RING.step + RING.stepMore * Math.max(0, d - 1));
}
Spellwright.ringMoveMs = _moveMs;

/** The level the rings show `ms` after they started moving from one level to another. */
function _levelAt(from, to, ms) {
  const dur = _moveMs(from, to);
  if (!dur || ms >= dur) return to;
  if (!(ms > 0)) return from;
  return from + (to - from) * easeOut(ms / dur);
}
Spellwright.ringLevelAt = _levelAt;

/**
 * The burst, `ms` after the cast. collapse 0..1 pulls the rings to the inner
 * radius; rings is their brightness; burst is -1 until the one ring starts,
 * then 0..1 of its way out; fade is that ring's brightness and width; glow is
 * the short swell of light on the token.
 */
function _burstFrame(ms) {
  const t = Number(ms) || 0;
  return {
    collapse: easeIn(seg(t, 0, RING.collapse)),
    rings: 1 - seg(t, RING.ringsGone[0], RING.ringsGone[1]),
    burst: t >= RING.burst[0] ? easeOut(seg(t, RING.burst[0], RING.burst[1])) : -1,
    fade: 1 - seg(t, RING.burst[0], RING.burst[1]),
    glow: Math.sin(Math.PI * seg(t, RING.glow[0], RING.glow[1])),
    done: t >= RING.total
  };
}
Spellwright.burstFrame = _burstFrame;

/**
 * May this client draw on the token? Never on one it cannot see (out of sight,
 * in fog), and never on a hidden token for a player, so the light cannot give
 * away where a creature stands.
 */
function _canSee(token, isGM = globalThis.game?.user?.isGM === true) {
  return !!token && !token.destroyed && token.visible === true && !(token.document?.hidden && !isGM);
}
Spellwright.ringsCanSee = _canSee;

/** A busy screen: draw the whole burst, only its one ring, or nothing. */
function _budget(playing) {
  const n = Number(playing) || 0;
  return n >= RING.maxBursts ? "skip" : n >= RING.thinFrom ? "thin" : "full";
}
Spellwright.ringsBudget = _budget;

/** The level the rings show: the one under the pointer, else the one picked. */
function _choice(hover, pick) {
  return levelOf(hover) || levelOf(pick);
}
Spellwright.ringsChoice = _choice;

/**
 * The level the burst shows. The level picked in Spellwright's window, unless
 * the cast went on through dnd5e's own window ("Cast at base"), where the
 * player may still have chosen another slot: then it is the slot really used.
 */
function _burstLevel({ level, base, dialog = false, slotLevel = null, scaling = null } = {}) {
  const picked = levelOf(level) || levelOf(base) || 1;
  if (!dialog) return picked;
  const used = levelOf(slotLevel) || (levelOf(base) ? levelOf(levelOf(base) + (Number(scaling) || 0)) : 0);
  return used || picked;
}
Spellwright.burstLevel = _burstLevel;

/** The middle of the token as drawn right now, so the rings ride along while it moves. */
function _center(token) {
  const x = Number(token?.position?.x), y = Number(token?.position?.y);
  const w = Number(token?.w), h = Number(token?.h);
  if ([x, y, w, h].every(Number.isFinite)) return { x: x + w / 2, y: y + h / 2 };
  const c = token?.center;
  return { x: Number(c?.x) || 0, y: Number(c?.y) || 0 };
}
Spellwright.ringsCenter = _center;

function _tokenRadius(token) {
  const r = Math.max(Number(token?.w) || 0, Number(token?.h) || 0) / 2;
  return r > 0 ? r : 50;
}

/** Blend two 0xRRGGBB colours, k 0..1. */
function _mix(a, b, k) {
  const q = clamp(k);
  const m = (s) => Math.round(((a >> s) & 255) + ((((b >> s) & 255) - ((a >> s) & 255)) * q));
  return (m(16) << 16) | (m(8) << 8) | m(0);
}
Spellwright.ringsMix = _mix;

/* --------------------------------------------------------------- switches */

/** This screen's own switch for the whole moment (on unless turned off). */
function _enabled() {
  try {
    return Spellwright.safeSettings?.().castRings !== false;
  } catch (err) {
    return false;
  }
}

/** Keep still? The Motion setting, the combat kit's switch and the system's reduce motion, in one. */
function _still() {
  try {
    return typeof Spellwright.calm === "function" ? Spellwright.calm() === true : true;
  } catch (err) {
    return true;
  }
}

/* ---------------------------------------------------------------- drawing */

/** Everything drawn on this client, so a scene change can clear it all. */
const live = new Set();

let lightTex = null;
/** One soft round light (white; sprites tint it), made once. */
function _lightTexture(P) {
  if (lightTex && !lightTex.baseTexture?.destroyed) return lightTex;
  try {
    const c = globalThis.document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.4, "rgba(255,255,255,0.45)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    lightTex = P.Texture.from(c);
  } catch (err) {
    lightTex = P.Texture?.WHITE ?? null;
  }
  return lightTex;
}

function _lightSprite(P, color, radius) {
  const s = new P.Sprite(_lightTexture(P));
  s.anchor?.set?.(0.5);
  s.tint = color;
  s.blendMode = P.BLEND_MODES?.ADD ?? 1;
  s.width = radius * 2;
  s.height = radius * 2;
  return s;
}

/**
 * Put an empty stage on the token: a dark under-stroke (so the light still
 * reads on a bright map), the glow, and the rings, in that order.
 * @returns {object|null} the entry, or null when there is nowhere to draw
 */
function _ringStage(token) {
  const P = globalThis.PIXI, cv = globalThis.canvas;
  if (!P || !cv?.ready || !cv.interface || !cv.app?.ticker || !token || token.destroyed) return null;
  let root = null;
  try {
    root = new P.Container();
    root.eventMode = "none";
    root.name = "spellwright-rings";
    const r = _tokenRadius(token);
    const shade = new P.Graphics();
    const glow = new P.Container();
    glow.addChild(_lightSprite(P, RING.color, r * RING.glowRadius));
    const heart = _lightSprite(P, _mix(RING.color, RING.white, 0.75), r * RING.glowRadius * 0.35);
    heart.alpha = 0.35;   // a warm middle, not a white-out of the token's art
    glow.addChild(heart);
    glow.alpha = 0;
    const lit = new P.Graphics();
    lit.blendMode = P.BLEND_MODES?.ADD ?? 1;
    root.addChild(shade);
    root.addChild(glow);
    root.addChild(lit);
    const entry = {
      root, shade, glow, lit, token, dead: false, tick: null,
      mode: "charge", from: 0, to: 0, since: _now(), top: 1, still: false,
      drawn: null, drawnTop: null, leaving: null, burstAt: null, everyone: false,
      level: 0, start: 0, appear: 0, thin: false
    };
    const c = _center(token);
    root.position.set(c.x, c.y);
    root.visible = _canSee(token);
    // The interface group sorts its children by zIndex (grid 0, tokens 200, drawings 500, controls 1000): with
    // none the rings were sorted under the token art. Just above the tokens.
    root.zIndex = (Number(cv.tokens?.zIndex) || 200) + 1;
    cv.interface.addChild(root);
    entry.tick = () => _tick(entry);
    live.add(entry);
    cv.app.ticker.add(entry.tick);
    return entry;
  } catch (err) {
    console.warn("Spellwright | could not draw the rings", err);
    try { root?.destroy?.({ children: true }); } catch (e) { /* nothing was drawn */ }
    return null;
  }
}

/** End an entry: off the ticker, every PIXI object destroyed. Safe to call twice. */
function _finish(entry) {
  if (!entry || entry.dead) return;
  entry.dead = true;
  live.delete(entry);
  try { globalThis.canvas?.app?.ticker?.remove(entry.tick); } catch (err) { /* the canvas is already gone */ }
  try { entry.handle?.stop?.(); } catch (err) { /* already down */ }
  try { if (entry.root && !entry.root.destroyed) entry.root.destroy({ children: true }); } catch (err) { /* already destroyed */ }
}

/* --------------------------------------------------- 0.20.0: the Orrery */

// With Motion on, the moment is the look the owner picked from docs/hero-fx/spellwright-looks.html, look A Orrery (it
// replaced 0.19.0's slot dial): one tilted orbit per level chosen round the caster, a planet riding each, the level in gilt
// under the token; the cast lines the planets up above the caster, fires a column of light, flings the orbits outward and
// lets motes drift down. It is drawn by the live engine (scripts/fx/live, loaded on the first window, never at load) from
// the same entry the rings use: every level move, the cast at the level really cast and a window closed with no cast are
// written into the entry as before and read into the look's story here. A screen that only sees the cast (another
// player's) sees the orrery stand at the level cast for a moment first (story.pre). Motion off (the rings appear and go at
// once) and a look that fails to load keep the rings.
const ENGINE_URL = (() => {
  try { return new URL("./fx/live/engine.js", globalThis.document.currentScript.src).href; } catch (err) { return "/modules/spellwright/scripts/fx/live/engine.js"; }
})();
let engine = null, engineDown = false;
/** The live engine, loaded once. Rejects (and the rings stand in from then on) when it cannot load. */
Spellwright.fxEngine = () => (engine ??= import(ENGINE_URL).catch((err) => {
  engineDown = true; engine = null;
  console.warn("Spellwright | the orrery is unavailable, showing the rings", err);
  throw err;
}));
const NEVER = 1e9;
/** A cast seen whole on another screen: the orrery stands at its level this long before the cast plays (the page's 0.45 s). */
const PRE = 0.45;
/** The look's place: the caster stands where the page's does, and a token bigger than the page's scales it up. */
const ORRERY = Object.freeze({ look: (B) => B.OrreryLive.orrery, phase: (B) => B.OrreryLive.phase, home: Object.freeze({ x: 480, y: 300 }), baseR: 58, key: "B", others: 3 });
Spellwright.ORRERY = ORRERY;
/** Draw the orrery (not the rings) on this screen now? Motion on and the look not known to be broken. */
const _lookWanted = () => !engineDown && !_still() && Spellwright._lookOff !== true;

/** The orrery for a token: an entry like the rings', whose story the engine draws. Null when there is nowhere to draw. */
function _lookStage(token) {
  const cv = globalThis.canvas;
  if (!cv?.ready || !cv.app?.ticker || !token || token.destroyed) return null;
  const born = _now();
  const entry = {
    live: true, root: null, token, dead: false, tick: null, handle: null, born,
    mode: "charge", from: 0, to: 0, since: born, top: 1, still: false,
    drawn: null, drawnTop: null, leaving: null, burstAt: null, everyone: false,
    level: 0, start: 0, appear: 0, thin: false,
    story: { moves: [], cast: NEVER, L: 1, gone: NEVER, pre: false, ordinal: (n) => Spellwright.ordinal?.(n) ?? String(n) }, noted: 0
  };
  const clock = () => (_now() - born) / 1000;
  entry.tick = () => _lookTick(entry, clock);
  live.add(entry);
  cv.app.ticker.add(entry.tick);
  Spellwright.fxEngine()
    .then((E) => (entry.dead ? null : E.play(ORRERY, token, entry.story, { clock, onDone: () => _finish(entry) })))
    .then((h) => { if (entry.dead) h?.stop?.(); else if (h) entry.handle = h; else _toRings(entry); })
    .catch((err) => { if (!entry.dead) { console.warn("Spellwright | the orrery failed, showing the rings", err); _toRings(entry); } });
  return entry;
}

/**
 * The story's cast, from the entry's: at the level really cast. A cast with no level chosen on this screen first (another
 * player's, seen whole) stands the orrery at that level for PRE seconds, then plays. Pure.
 * @param {object} story  the look's story (changed in place)
 * @param {number} s      the story's seconds now
 * @param {number} level  the level cast
 */
function _storyCast(story, s, level) {
  story.L = levelOf(level) || 1;
  story.pre = !story.moves.length;
  story.cast = story.pre ? s + PRE : s;
  return story;
}
Spellwright.orreryCast = _storyCast;

/** The entry's story kept in step with what the window and the cast wrote into it (the engine draws from the story). */
function _lookTick(entry, clock) {
  try {
    if (entry.dead) return;
    if (!entry.token || entry.token.destroyed) return _finish(entry);
    // Each change is dated when it happened (entry.since, entry.start, entry.leaving), not when this frame came round, so
    // a slow screen still plays every level the window passed through, at its own time.
    const st = entry.story, s = clock(), at = (ms) => (Number.isFinite(ms) ? Math.min(s, Math.max(0, (ms - entry.born) / 1000)) : s);
    if (entry.mode === "charge" && entry.to !== entry.noted) { st.moves.push([at(entry.since), entry.to]); entry.noted = entry.to; }
    if (entry.mode === "burst" && st.cast >= NEVER) _storyCast(st, at(entry.start), entry.level);
    if (entry.leaving !== null && st.gone >= NEVER && st.cast >= NEVER) st.gone = at(entry.leaving);
    if (entry.mode === "charge" && entry.leaving === null && entry.burstAt !== null && _now() >= entry.burstAt) {
      // The demo's own cast.
      if (entry.everyone) _emitBurst(entry.token, entry.to, entry.top);
      _toBurst(entry, entry.to);
    }
  } catch (err) {
    _finish(entry);
  }
}

/** The orrery could not be drawn: the rings take the entry over where it stands (same level, same cast, same fade). */
function _toRings(entry) {
  if (entry.dead) return;
  const ring = _ringStage(entry.token);
  if (ring) {
    for (const k of ["mode", "from", "to", "since", "top", "still", "leaving", "burstAt", "everyone", "level", "start", "appear", "thin"]) ring[k] = entry[k];
    for (const c of charges.values()) if (c.entry === entry) c.entry = ring;
  }
  _finish(entry);
}

/** The rings or the orrery for a token, as Motion and the look allow. */
function _stage(token) {
  return (_lookWanted() ? _lookStage(token) : null) ?? _ringStage(token);
}

/**
 * A circle of soft light: a bright core line inside a glow that thins out to
 * `halo` wide. The glow is several faint strokes laid over each other (they
 * add up), so it has no hard edge.
 * @param {object} g       the additive Graphics
 * @param {number} R       radius
 * @param {number} a       brightness 0..1
 * @param {number} core    width of the core line
 * @param {number} halo    full width of the glow
 * @param {number} hot     how far the core leans to white, 0..1
 */
function _glowCircle(g, R, a, core, halo, hot) {
  if (a <= 0.004 || R <= 0) return;
  for (let i = RING.soft; i >= 1; i--) {
    const w = core + (halo - core) * Math.pow(i / RING.soft, 1.4);
    g.lineStyle({ width: w, color: RING.color, alpha: RING.softAlpha * a });
    g.drawCircle(0, 0, R);
  }
  g.lineStyle({ width: core, color: _mix(RING.color, RING.white, hot), alpha: 0.9 * a });
  g.drawCircle(0, 0, R);
}

/** How wide a ring's core line is on a token of radius r. */
const _coreWidth = (r) => Math.max(1.5, r * 0.045);

/** One ring of light at radius R, over a faint dark surround so it still reads on a bright map. */
function _ring(entry, R, a, r, gapPx) {
  if (a <= 0.004 || R <= 0) return;
  const core = _coreWidth(r);
  const halo = Math.max(core + 2, Math.min(r * 0.4, gapPx * 0.95));
  entry.shade.lineStyle({ width: halo * 1.15, color: 0x000000, alpha: 0.16 * a });
  entry.shade.drawCircle(0, 0, R);
  entry.shade.lineStyle({ width: core + (halo - core) * 0.5, color: 0x000000, alpha: 0.2 * a });
  entry.shade.drawCircle(0, 0, R);
  _glowCircle(entry.lit, R, a, core, halo, 0.15);
}

/**
 * Draw the rings for level L. A ring that is still lighting sits a little
 * inside its place and moves out as it brightens. `collapse` 0..1 pulls every
 * ring to the inner radius; `gain` scales their brightness.
 */
function _drawRings(entry, L, collapse = 0, gain = 1) {
  entry.lit.clear();
  entry.shade.clear();
  if (gain <= 0.004) return;
  const r = _tokenRadius(entry.token), top = Math.max(1, entry.top);
  const gapPx = _gap(top) * r, inner = r * RING.inner;
  const n = Math.min(RING.maxLevel, Math.ceil(L));
  for (let k = 1; k <= n; k++) {
    const a = _alpha(L, k);
    const rest = _radius(k - (1 - a) * RING.rise, r, top);
    _ring(entry, rest + (inner - rest) * collapse, a * gain, r, gapPx);
  }
}

/** The burst's one ring: wide and white-hot as it leaves, thin and gone at the end. */
function _drawBurst(entry, f) {
  if (f.burst < 0 || f.fade <= 0.004) return;
  const r = _tokenRadius(entry.token);
  const R = r * (RING.inner + RING.burstReach * f.burst);
  const w = r * (0.13 * f.fade + 0.02);
  _glowCircle(entry.lit, R, f.fade, w, w * 4.5, 1);
}

/** Turn a charge into its burst, from where its rings stand. */
function _toBurst(entry, level) {
  entry.mode = "burst";
  entry.level = levelOf(level) || 1;
  entry.top = Math.max(entry.top, entry.level);
  entry.start = _now();
  entry.appear = 0;
  entry.leaving = null;
  entry.burstAt = null;
  if (entry.root) entry.root.alpha = 1;
}

function _tick(entry) {
  try {
    const tok = entry.token;
    if (entry.dead) return;
    if (entry.root.destroyed || !tok || tok.destroyed) return _finish(entry);
    const c = _center(tok);
    entry.root.position.set(c.x, c.y);
    entry.root.visible = _canSee(tok);
    const now = _now();

    if (entry.mode === "burst") {
      const ms = now - entry.start, f = _burstFrame(ms);
      if (f.done) return _finish(entry);
      const appear = entry.appear ? clamp(ms / entry.appear) : 1;
      _drawRings(entry, entry.level, f.collapse, entry.thin ? 0 : f.rings * appear);
      _drawBurst(entry, f);
      entry.glow.alpha = entry.thin ? 0 : RING.glowAlpha * f.glow;
      const s = 0.85 + 0.25 * easeOut(seg(ms, RING.glow[0], RING.glow[1]));
      entry.glow.scale?.set?.(s, s);
      return;
    }

    const L = entry.still ? entry.to : _levelAt(entry.from, entry.to, now - entry.since);
    if (L !== entry.drawn || entry.top !== entry.drawnTop) {
      _drawRings(entry, L);
      entry.drawn = L;
      entry.drawnTop = entry.top;
    }
    if (entry.leaving !== null) {
      const k = entry.still ? 1 : clamp((now - entry.leaving) / RING.fadeOut);
      entry.root.alpha = 1 - k;
      if (k >= 1) return _finish(entry);
    } else if (entry.burstAt !== null && now >= entry.burstAt) {
      // The demo's own cast.
      if (entry.everyone) _emitBurst(entry.token, entry.to, entry.top);
      if (entry.still) return _finish(entry);
      _toBurst(entry, entry.to);
    }
  } catch (err) {
    _finish(entry);   // a token that went away mid-effect simply ends it
  }
}

/** Clear everything drawn (canvasTearDown, and after a test). Open windows draw again on the next scene. */
function _clear() {
  for (const entry of [...live]) _finish(entry);
  try { engine?.then((E) => E.stopAll()).catch(() => {}); } catch (err) { /* nothing loaded */ }
}
Spellwright.ringsClear = _clear;
Spellwright.ringsLive = () => live.size;

const _burstsPlaying = () => [...live].filter((e) => e.mode === "burst").length;

/* ----------------------------------------------------------------- charge */

/** One per open window: who is choosing, at what level, and what is drawn for it. */
const charges = new Map();

/** The caster's token on the scene this client is looking at, the selected one first. */
function _tokenFor(actor) {
  try {
    if (!globalThis.canvas?.ready || !actor) return null;
    const list = (actor.getActiveTokens?.(false, false) ?? []).filter((t) => t && !t.destroyed);
    return list.find((t) => t.controlled) ?? list[0] ?? null;
  } catch (err) {
    return null;
  }
}
Spellwright.ringsTokenFor = _tokenFor;

function _setLevel(charge, level) {
  const to = levelOf(level);
  const entry = charge.entry;
  if (entry && !entry.dead && entry.mode === "charge" && entry.to !== to) {
    const now = _now();
    entry.from = entry.still ? entry.to : _levelAt(entry.from, entry.to, now - entry.since);
    entry.to = to;
    entry.since = now;
    // The Orrery's story hears every move as it happens, even two between frames.
    if (entry.story && entry.noted !== to) { entry.story.moves.push([Math.max(0, (now - entry.born) / 1000), to]); entry.noted = to; }
  }
  charge.level = to;
}

/**
 * Show (or move) the rings for a window.
 * @param {object} owner  the window
 * @param {object} opts   { actor, level, top }
 * @returns {object|null} the charge
 */
function _show(owner, { actor, level, top } = {}) {
  if (!owner) return null;
  let charge = charges.get(owner);
  if (!charge) {
    charge = { owner, actor, level: 0, top: 1, state: "open", entry: null, base: 0, dialog: false, timer: null };
    charges.set(owner, charge);
  }
  if (charge.state !== "open") return charge;
  charge.actor = actor ?? charge.actor;
  charge.top = Math.max(levelOf(top), levelOf(level), 1);
  if (charge.entry?.dead) charge.entry = null;
  const still = _still();
  if (!charge.entry && _enabled()) {
    // No token on this scene: no rings (and nothing to burst round later).
    const entry = _stage(_tokenFor(charge.actor));
    if (entry) {
      entry.from = 0;
      entry.to = 0;
      entry.since = _now();
      charge.entry = entry;
    }
  }
  if (charge.entry) {
    charge.entry.top = charge.top;
    charge.entry.still = still;
  }
  _setLevel(charge, level);
  return charge;
}
Spellwright.ringsShow = _show;

/**
 * The window is done and no spell went off: the rings fade out quietly. Does
 * nothing once they have burst.
 * @param {object} owner
 */
function _release(owner) {
  const charge = charges.get(owner);
  if (!charge) return;
  charges.delete(owner);
  if (charge.timer) clearTimeout(charge.timer);
  const entry = charge.entry;
  if (entry && !entry.dead && entry.mode === "charge") {
    if (_still()) _finish(entry);
    else if (entry.leaving === null) entry.leaving = _now();
  }
}
Spellwright.ringsRelease = _release;

/**
 * The player has picked: hold the rings at that level until the spell goes
 * off (they burst) or the cast stops (ringsRelease).
 * @param {object} owner
 * @param {object} opts  { level, base, dialog } dialog: the cast goes on through dnd5e's own window
 */
function _arm(owner, { level, base, dialog = false } = {}) {
  const charge = charges.get(owner);
  if (!charge || charge.state !== "open") return;
  charge.state = "armed";
  charge.base = levelOf(base);
  charge.dialog = dialog === true;
  _setLevel(charge, level);
  charge.timer = setTimeout(() => _release(owner), RING.holdMs);
  charge.timer?.unref?.();
}
Spellwright.ringsArm = _arm;

function _emitBurst(token, level, top) {
  try {
    const scene = globalThis.canvas?.scene?.id ?? null;
    const id = token?.id ?? token?.document?.id ?? null;
    if (!scene || !id) return;
    game.socket?.emit?.(SOCKET, { op: "burst", scene, token: id, level: levelOf(level), top: levelOf(top) });
  } catch (err) {
    console.warn("Spellwright | could not send the burst", err);
  }
}

/**
 * dnd5e.postUseActivity: the spell has gone off. If it is the cast a window
 * here is holding rings for, they burst, on this screen and for everyone else.
 * Never returns a value: false from this hook would stop dnd5e's own follow-up.
 */
function _onPostUse(activity, usageConfig) {
  try {
    if (!Spellwright._pending) return;
    const actor = activity?.actor;
    if (!actor) return;
    const charge = [...charges.values()].find((c) => c.state === "armed"
      && (c.actor === actor || (!!c.actor?.uuid && c.actor.uuid === actor.uuid)));
    if (!charge) return;
    charges.delete(charge.owner);
    if (charge.timer) clearTimeout(charge.timer);
    const level = _burstLevel({
      level: charge.level, base: charge.base, dialog: charge.dialog,
      slotLevel: actor.system?.spells?.[usageConfig?.spell?.slot]?.level,
      scaling: usageConfig?.scaling
    });
    const entry = charge.entry && !charge.entry.dead ? charge.entry : null;
    const token = entry?.token ?? _tokenFor(actor);
    if (!token) return;
    _emitBurst(token, level, Math.max(charge.top, level));
    if (!entry) return;
    if (_still()) return void _finish(entry);
    _toBurst(entry, level);
  } catch (err) {
    console.error("Spellwright | could not burst the rings", err);
  }
}
Spellwright._onRingsPostUse = _onPostUse;

/**
 * Draw the burst on this screen for a cast made on another one. Only on the
 * scene it happened on, only round a token this client can see.
 * @param {object} data  { scene, token, level, top } token: an id, or a token on the canvas
 * @returns {object|null} what is playing, or null when nothing was drawn
 */
function _playBurst({ scene = null, token = null, level = 1, top = 1 } = {}) {
  try {
    if (!_enabled() || _still()) return null;
    const cv = globalThis.canvas;
    if (!cv?.ready || (scene && cv.scene?.id !== scene)) return null;
    const tok = typeof token === "string" ? cv.tokens?.get?.(token) ?? null : token;
    if (!_canSee(tok)) return null;
    const mode = _budget(_burstsPlaying());
    if (mode === "skip") return null;
    const entry = _stage(tok);
    if (!entry) return null;
    entry.top = Math.max(levelOf(top), levelOf(level), 1);
    _toBurst(entry, level);
    entry.appear = RING.appear;
    entry.thin = mode === "thin";
    return entry;
  } catch (err) {
    console.warn("Spellwright | could not draw the burst", err);
    return null;
  }
}
Spellwright.playBurst = _playBurst;

/**
 * A burst sent by another screen. Only drawn when Foundry's own sender id (never
 * anything in the message) names a GM or an owner of that token's actor, so a
 * player cannot set off light round someone else's token.
 * @param {object} msg
 * @param {string} senderId  Foundry's second argument to the socket listener
 */
function _senderMayBurst(msg, senderId) {
  const sender = globalThis.game?.users?.get?.(senderId);
  if (!sender) return false;
  if (sender.isGM) return true;
  const cv = globalThis.canvas;
  if (typeof msg?.token !== "string" || (msg.scene && cv?.scene?.id !== msg.scene)) return false;
  const actor = cv?.tokens?.get?.(msg.token)?.actor ?? null;
  return actor?.testUserPermission?.(sender, "OWNER") === true;
}
Spellwright.senderMayBurst = _senderMayBurst;

function _onSocket(msg, senderId) {
  if (msg?.op !== "burst") return false;
  if (!_senderMayBurst(msg, senderId)) return false;
  _playBurst({ scene: msg.scene, token: typeof msg.token === "string" ? msg.token : null, level: msg.level, top: msg.top });
  return true;
}
Spellwright._onRingsSocket = _onSocket;

/* ----------------------------------------------------------------- window */

/** The level the window shows: under the pointer, else the row or slot picked, else the base row. */
function _windowLevel(root, hover) {
  const pick = root?.querySelector?.(".sw-q-row.sw-q-pick[data-level], .sw-rail .sw-sel[data-level]")
    ?? root?.querySelector?.(".sw-q-base[data-level]");
  return _choice(hover, pick?.dataset?.level);
}

/**
 * 0.19.2: the window's highlight follows the pointer, so the moment and the window never show two levels at once.
 * 0.19.3: and Enter casts what is lit. While the pointer rests on a quick-question row, that row wears the pick and takes
 * the keyboard focus (Enter on a focused row casts it). When the pointer leaves, the focus goes back to the row that had
 * it before (the suggestion, or a row reached with Tab) and that row wears the pick again. With no pointer on a row the
 * pick is the focused row, else the row the window picked on its first look after each render.
 * `doc` is the page (for the focused element); tests hand in a fake.
 */
function _followPointer(root, hoverEl, doc = globalThis.document) {
  const rows = [...(root?.querySelectorAll?.(".sw-q-row[data-level]") ?? [])];
  if (!rows.length) return null;
  for (const r of rows) if (r.dataset && r.dataset.swHome === undefined) r.dataset.swHome = r.classList.contains("sw-q-pick") ? "1" : "0";
  const usable = (r) => !!r && !r.disabled && rows.includes(r);
  const hot = usable(hoverEl) ? hoverEl : null;
  const focused = usable(doc?.activeElement) ? doc.activeElement : null;
  if (hot) {
    // Remember where the keyboard was, once per visit of the pointer, to give it back on leave.
    // (Also when the first row the pointer meets is the focused one: found live, the pointer crossed 2nd on its way to 3rd.)
    if (root._swFocusBack === undefined) root._swFocusBack = focused;
  }
  const back = !hot && root._swFocusBack !== undefined ? root._swFocusBack : null;
  if (!hot) root._swFocusBack = undefined;
  const home = rows.find((r) => r.dataset.swHome === "1") ?? null;
  const lit = hot ?? (usable(back) ? back : null) ?? focused ?? home;
  // The class first, then the focus: the window's own focus handler then sees the row already lit and does not glide.
  for (const r of rows) r.classList.toggle("sw-q-pick", r === lit);
  if (lit && (hot || usable(back)) && doc?.activeElement !== lit) {
    try { lit.focus?.({ preventScroll: true }); } catch { /* a row that cannot take focus keeps the highlight */ }
  }
  return lit;
}
Spellwright.ringsFollowPointer = _followPointer;

function _levelEls(root) {
  return [...(root?.querySelectorAll?.("[data-level]") ?? [])];
}

/**
 * Light the pips of every level up to `level` (a spent pip stays empty). What
 * showed before is put back first without moving, because a re-render brings
 * new elements; only the levels that changed then fill or drain.
 * @returns {number} how many pips are lit
 */
function _paintPips(app, root, level) {
  const els = _levelEls(root);
  const levels = els.map((el) => levelOf(el.dataset?.level)).filter(Boolean);
  const low = levels.length ? Math.min(...levels) : 1;
  const prev = levelOf(app._ringShown);
  const from = Math.max(prev, low - 1);
  let lit = 0;
  const apply = (L, moving) => {
    lit = 0;
    for (const el of els) {
      const lv = levelOf(el.dataset?.level);
      const on = lv > 0 && lv <= L;
      const wait = !moving ? 0 : lv > from ? (lv - from - 1) * RING.pipStagger : (from - lv) * RING.pipStagger;
      for (const pip of el.querySelectorAll?.(".sw-pip") ?? []) {
        const light = on && !pip.classList.contains("sw-pip-spent");
        pip.style?.setProperty?.("--sw-lit-delay", `${Math.min(RING.pipCap, Math.max(0, wait))}ms`);
        pip.classList.toggle("sw-pip-lit", light);
        if (light) lit++;
      }
    }
  };
  apply(prev, false);
  if (level !== prev) {
    void root.offsetWidth;   // let the old state land before the new one moves
    apply(level, true);
  }
  app._ringShown = level;
  return lit;
}

/** Bring the rings and the pips in line with what the window shows now. */
function _sync(app) {
  const root = app?.element;
  if (!root?.querySelector) return;
  // The player has picked and the cast is on its way: leave the rings as they are.
  if (charges.get(app)?.state === "armed") return;
  const on = _enabled();
  root.classList?.toggle?.("sw-still", _still());
  _followPointer(root, app._ringHoverEl ?? null);
  const level = _windowLevel(root, app._ringHover);
  _paintPips(app, root, on ? level : 0);
  if (!level) return _release(app);
  const top = Math.max(1, ..._levelEls(root).map((el) => levelOf(el.dataset?.level)));
  _show(app, { actor: app.actor, level, top });
}

/** Windows whose pointer and focus are already being followed. */
const bound = new WeakSet();

/**
 * Called on every render of the console. Follows the pointer and the keyboard
 * focus (once per window) and draws the rings and the pips for what is chosen.
 * @param {object} app  the console window
 */
function _attach(app) {
  try {
    const root = app?.element;
    if (!root?.querySelector) return;
    if (!bound.has(app)) {
      bound.add(app);
      root.addEventListener("pointerover", (ev) => {
        const el = ev.target?.closest?.("[data-level]");
        const lv = el && !el.disabled ? levelOf(el.dataset?.level) || null : null;
        if (lv === (app._ringHover ?? null) && (el ?? null) === (app._ringHoverEl ?? null)) return;
        app._ringHover = lv;
        app._ringHoverEl = lv ? el : null;
        _safeSync(app);
      });
      root.addEventListener("pointerleave", () => {
        if ((app._ringHover ?? null) === null) return;
        app._ringHover = null;
        app._ringHoverEl = null;
        _safeSync(app);
      });
      // 0.19.3: a key (Tab, an arrow) hands the highlight to the keyboard: the row under a resting pointer lets go, and
      // the focus stays where the key takes it. Enter and Space cast the focused (lit) row, so they leave it be.
      root.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " " || !app._ringHoverEl) return;
        app._ringHover = null;
        app._ringHoverEl = null;
        root._swFocusBack = undefined;
      }, true);
      root.addEventListener("focusin", () => _safeSync(app));
    }
    _sync(app);
  } catch (err) {
    console.error("Spellwright | could not show the rings", err);
  }
}
Spellwright.ringsAttach = _attach;

function _safeSync(app) {
  try {
    // A window that is casting keeps what it has.
    if (app?._casting) return;
    _sync(app);
  } catch (err) {
    console.error("Spellwright | could not show the rings", err);
  }
}

/* ------------------------------------------------------------------- demo */

/**
 * Play a moment on demand, changing nothing in the game. GM only.
 *   game.modules.get("spellwright").api.motion.demo("rings", token, { level: 5 })
 * "rings": the rings light up to `level` round the token, hold, then burst.
 * `token` may be left out (the selected token is used). `everyone: true` also
 * sends the burst to the other screens, as a real cast does.
 * @returns {boolean} whether anything was drawn
 */
function _demo(name = "rings", token = null, { level = 3, everyone = false } = {}) {
  const say = (key, data) => { ui.notifications?.warn?.(game.i18n.format(`SPELLWRIGHT.Demo.${key}`, data ?? {})); return false; };
  try {
    if (game.user?.isGM !== true) return say("NotGM");
    if (name !== "rings") return say("Unknown", { name: String(name) });
    if (!_enabled()) return say("Off");
    const tok = token?.object ?? token ?? globalThis.canvas?.tokens?.controlled?.[0] ?? null;
    if (!_canSee(tok)) return say("NoToken");
    const n = levelOf(level) || 1;
    const entry = _stage(tok);
    if (!entry) return say("NoToken");
    entry.still = _still();
    entry.top = Math.max(5, n);
    entry.from = 0;
    entry.to = n;
    entry.since = _now();
    entry.everyone = everyone === true;
    entry.burstAt = entry.since + (entry.still ? 1000 : _moveMs(0, n) + RING.demoHold);
    if (entry.still) ui.notifications?.info?.(game.i18n.localize("SPELLWRIGHT.Demo.Still"));
    return true;
  } catch (err) {
    console.error("Spellwright | the demo failed", err);
    return false;
  }
}
Spellwright.motionDemo = _demo;

function _registerRings() {
  Hooks.on("dnd5e.postUseActivity", _onPostUse);
  Hooks.on("canvasTearDown", _clear);
  Hooks.once("ready", () => {
    try {
      game.socket?.on?.(SOCKET, _onSocket);
    } catch (err) {
      console.error("Spellwright | could not listen for the burst", err);
    }
  });
}
Spellwright.registerRings = _registerRings;
})();
