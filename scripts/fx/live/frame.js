// Spellwright live engine, the pure part (0.19.0, after Table Dock 0.16.0 and after Relics of Barovia 0.4.0's fx/live/frame.js): how a look drawn on the
// review stage is laid over the real canvas. Looks are written in "review units": a grid square is 110 units and a hero
// token's radius about 55. A frame maps those units onto the scene around a token. Nothing here touches Foundry or PIXI.

/** A grid square on the review stage, in review units. */
export const REVIEW_GRID = 110;
/** The largest camera shake, in screen pixels, whatever a look asks for. */
export const MAX_SHAKE = 3;

/**
 * The frame for one light: review units are scaled by k (grid size / 110) and placed so that `home` (review units) lands on
 * `center` (canvas). toCanvas / toReview convert points both ways.
 */
export function frameFor(center, home, gridSize) {
  const k = (Number(gridSize) || 100) / REVIEW_GRID;
  const origin = { x: center.x - k * home.x, y: center.y - k * home.y };
  return {
    k, origin,
    toCanvas: (p) => ({ x: origin.x + k * p.x, y: origin.y + k * p.y }),
    toReview: (p) => ({ x: (p.x - origin.x) / k, y: (p.y - origin.y) / k })
  };
}

/** A token's radius in review units, from its width on the canvas. */
export const reviewRadius = (width, k) => Math.max(10, (Number(width) || 100) / 2 / (k || 1));

/** The camera shake a look asked for, scaled from review units to screen pixels and held to a few pixels. */
export function capShake(amp, k = 1, max = MAX_SHAKE) {
  const a = Math.abs(Number(amp) || 0) * (k || 1) * 0.35;
  return Math.min(a, max);
}

/** The scene's whole rectangle (padding included) in review units, so the dark reaches every edge. */
export function coverOf(frame, dims) {
  const w = Number(dims?.width) || 0, h = Number(dims?.height) || 0, a = frame.toReview({ x: 0, y: 0 }), b = frame.toReview({ x: w, y: h });
  return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
}

/** Tokens within reach of a centre, nearest first. Each item needs x, y (canvas). reach in canvas pixels. */
export function nearest(center, items, reach) {
  return items.map((t) => ({ t, d: Math.hypot(t.x - center.x, t.y - center.y) }))
    .filter((e) => e.d > 1 && e.d <= reach).sort((a, b) => a.d - b.d).map((e) => e.t);
}

/**
 * Bookkeeping for one light: everything made is listed, and end() takes it all down once, in reverse order, even when a
 * step throws. Returns { add(fn), end(), done, size }.
 */
export function cleanup() {
  const steps = [];
  let done = false;
  return {
    add(fn) { if (done) { try { fn(); } catch { /* already down */ } } else steps.push(fn); return fn; },
    end() {
      if (done) return 0;
      done = true;
      let n = 0;
      while (steps.length) { const fn = steps.pop(); try { fn(); n++; } catch (err) { console.warn("spellwright fx cleanup", err); } }
      return n;
    },
    get done() { return done; },
    get size() { return steps.length; }
  };
}

/**
 * The glow, as the review stage's two blooms: the additive layer drawn small (a quarter and an eighth of the stage) and
 * blurred at that size, laid back over itself. The review stage's blurs (22 and 48 screen pixels at a zoom of 1.45) come
 * to about 15 and 33 review units; at a quarter, 15 units is about 4 texels, at an eighth 33 units is about 4 texels.
 */
export const GLOW = Object.freeze([
  Object.freeze({ scale: 0.25, blur: 4, quality: 3, alpha: 0.8 }),
  Object.freeze({ scale: 0.125, blur: 4, quality: 3, alpha: 0.55 })
]);
/** The glow's size in texels for one layer (it covers a 960 x 540 review stage around the light). */
export const glowSize = (g) => ({ width: Math.ceil(960 * g.scale), height: Math.ceil(540 * g.scale) });

/**
 * The held light's quiet loop: once the light has settled it is drawn at most `fps` times a second, and its glow is
 * drawn again only every `glowEvery` draws, so a light that stands for minutes while a player talks costs little.
 * `since` ms since the last draw. Pure.
 */
export const QUIET = Object.freeze({ fps: 30, glowEvery: 3 });
export const quietDue = (since, fps = QUIET.fps) => since >= 1000 / fps - 0.5;
