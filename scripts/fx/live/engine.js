// Spellwright live engine (0.19.0; 0.20.0 draws look A Orrery from docs/hero-fx/spellwright-looks.html) over the real canvas, after
// Table Dock 0.16.1's engine. play() starts one moment on a token and returns its handle; the caller owns the story (a plain
// object it changes as the game moves: each move of the level, the cast, a window closed with no cast) and the clock (seconds since the moment began). Each frame the look
// reads the story, so it never waits on the game and the game never waits on it. The look is in moments.js (generated from
// tools/fx-src, loaded on the first moment, never at load). A moment ends itself when its look says it is done, when its
// token leaves the canvas, or with stop(); stopAll() takes every one down (the canvas is going away).
import { MOD, kill, liveCount } from "./lib.js";
import { frameFor, reviewRadius, coverOf, nearest, cleanup } from "./frame.js";
import { LiveStage, Ref, centreOf } from "./live-stage.js";

let bundle = null;
/** The look, loaded once on the first moment. */
export const loadMoments = () => (bundle ??= import("./moments.js"));
/** No more than this many moments on one screen; one past it is not drawn (the plain fallback is not drawn either). */
export const MAX_LIVE = 4;

/** Is the token on this viewer's map? Never draw on one they cannot see, nor a GM-hidden one for a player. */
export const visible = (t) => !!t && !t.destroyed && t.visible !== false && !(t.document?.hidden && !game.user?.isGM);

const lights = new Set();
/** How many moments are playing on this screen. */
export const count = () => lights.size;

/** Up to n tokens this screen sees near a point, nearest first, never the ones in skip, as stand-ins for the look. */
function near(frame, at, skip, n) {
  const reach = 5 * (canvas.grid?.size || 100);
  const all = (canvas.tokens?.placeables ?? []).filter((t) => visible(t) && !skip.includes(t)).map((t) => Object.assign(centreOf(t), { t }));
  return nearest(at, all, reach).slice(0, n).map((e) => new Ref(e.t, frame.toReview(centreOf(e.t)), reviewRadius(e.t.w, frame.k), frame));
}

/**
 * Starts a moment. spec: { look(B) -> the look, phase(B) -> (story, s) => "done" | ..., home (review units, where the look
 * stands its token), baseR (the page token's radius: a bigger token scales the whole look up), key (the story's name for
 * the token's stand-in), others (how many nearby tokens catch its light) }. clock() is the story's seconds now. onDone runs
 * once when it ends, however it ends. Resolves the handle, or null when nothing could be drawn.
 */
export async function play(spec, token, story, { clock, onDone = null } = {}) {
  const B = await loadMoments();
  if (!canvas?.ready || !visible(token) || lights.size >= MAX_LIVE) return null;
  const grid = Number(canvas.grid?.size) || 100, k0 = grid / 110, r0 = reviewRadius(token.w, k0), z = Math.max(1, r0 / (spec.baseR || 64));
  const frame = frameFor(centreOf(token), spec.home, grid * z);
  const main = new Ref(token, spec.home, reviewRadius(token.w, frame.k), frame);
  story[spec.key] = main;
  story.others = near(frame, centreOf(token), [token], spec.others ?? 3);
  const bag = cleanup();
  let st, at;
  try {
    st = new LiveStage(B, { frame, cast: {}, anchor: token });
    bag.add(() => st.destroy());
    st.cover = coverOf(frame, canvas.dimensions);
    at = spec.look(B).play(st, story);
  } catch (err) { bag.end(); throw err; }
  const phase = spec.phase(B), ticker = canvas.app.ticker;
  const h = { story, token, frame, st, done: false, s: 0 };
  const end = () => {
    if (h.done) return;
    h.done = true; lights.delete(h);
    bag.end();
    try { onDone?.(h); } catch (err) { console.warn(`${MOD} | moment end`, err); }
  };
  h.stop = end;
  /** Another token joins the story (the giver, at the spend): a stand-in in this moment's frame, or null if unseen. */
  h.join = (key, tok) => {
    if (h.done || !visible(tok)) return null;
    const r = new Ref(tok, frame.toReview(centreOf(tok)), reviewRadius(tok.w, frame.k), frame);
    story[key] = r;
    return r;
  };
  h.tick = () => {
    if (h.done) return;
    // One switch for checks, CONFIG.debug.<module id>Fx = { hold: seconds }; unset at the table.
    const fx = globalThis.CONFIG?.debug?.[`${MOD.replace(/-(\w)/g, (_, c) => c.toUpperCase())}Fx`];
    const s = fx && fx.hold != null && Number.isFinite(Number(fx.hold)) ? Number(fx.hold) : Number(clock()) || 0;
    h.s = s;
    if (!token || token.destroyed || !canvas?.ready) return end();
    if (phase(story, s) === "done") return end();
    // Never on a token this viewer cannot see, even for a frame (it may walk into fog and out again).
    const seen = visible(token);
    st.front.visible = st.back.visible = seen;
    if (!seen) return;
    for (const r of [main, ...(story.others ?? []), ...(spec.joins ?? []).map((key) => story[key])]) if (r?.token && !r.token.destroyed) r.follow(frame);
    try { at(s); st.frameDone({ glow: true, shake: true }); }
    catch (err) { console.error(`${MOD} | moment`, err); end(); }
  };
  lights.add(h);
  bag.add(() => { try { ticker.remove(h.tick); } catch { /* gone */ } });
  ticker.add(h.tick);
  h.tick();
  return h;
}

/** Every moment down at once, no fade (the canvas is going away). */
export function stopAll() { for (const h of [...lights]) h.stop(); return true; }

export { liveCount, kill };
