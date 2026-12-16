// The review stage's API laid over the real canvas (after Relics of Barovia 0.4.0's live engine; Marshal 0.19.0, Table Dock
// 0.16.1, Spellwright 0.19.0 and Second Throw 0.19.0 carry the same file; the last two add rimOut / rimIn, the page kit's
// outer rim and lit inner edge worked out from the token's own art). A look is written against the review stage (st.sprite, st.size, st.token, st.dim, st.shake, layers groundU /
// groundN / groundA under the tokens and fxN / fxA over them); here the ground layers go in the primary group just under
// the tokens and the effect layers in the interface group over them, scaled so a review grid square is a scene grid
// square. Real tokens stand in for the stage's tokens through Ref. The review stage's two blooms become two small glow
// textures redrawn from the additive layer (no filter ever runs at screen size).
import { spawn, spawnBack, kill } from "./lib.js";
import { GLOW, glowSize, capShake } from "./frame.js";
import { rimTexture, edgeInTexture } from "./rim.js";

// copyFrom takes p.raw when there is one: a copy of a token's picture copying its scale (moments.js __fit).
export const pt = (x, y) => ({ x, y, set(a, b = a) { this.x = a; this.y = b; return this; }, copyFrom(p) { const q = p?.raw ?? p; this.x = q.x; this.y = q.y; return this; } });
export const meshOf = (t) => (t?.mesh && !t.mesh.destroyed ? t.mesh : null);
/** Where a token is drawn now: its mesh follows a gliding token; token.center is the document's. */
export const centreOf = (t) => {
  const m = meshOf(t);
  if (m?.position && Number.isFinite(m.position.x) && Number.isFinite(m.position.y)) return { x: m.position.x, y: m.position.y };
  return t?.center ?? { x: 0, y: 0 };
};

/** A token as a look sees it: home and radius in review units, and writes that become changes on the real token. */
export class Ref {
  constructor(token, home, r, frame) {
    this.token = token; this.k = frame.k;
    this.home = { x: home.x, y: home.y, r };
    this.position = pt(home.x, home.y); this.scale = pt(r / 118, r / 118);
    this.rotation = 0; this.alpha = 1; this.visible = true; this.tint = 0xffffff; this.filters = null;
    const m = meshOf(token);
    this.texture = m?.texture ?? globalThis.PIXI?.Texture?.EMPTY ?? null;
    // A copy of the picture drawn at the look's nominal token scale covers the real token.
    const tw = Number(this.texture?.width) || 0, mw = Number(m?.width) || Number(token?.w) || 0;
    this.fit = tw && mw ? (mw / (tw * frame.k)) / (r / 118) : 1;
    this.base = null;
  }
  get x() { return this.position.x; } set x(v) { this.position.x = v; }
  get y() { return this.position.y; } set y(v) { this.position.y = v; }
  /** Puts the token where it stands now (review units), without writing anything to it. */
  follow(frame) { const c = frame.toReview(centreOf(this.token)); this.home.x = c.x; this.home.y = c.y; this.position.set(c.x, c.y); }
  /** The look's writes on the token: scale and fade (the only two the looks use on a real token). */
  apply() {
    const m = meshOf(this.token), T = this.token;
    if (!m) return;
    const b = (this.base ??= { sx: m.scale?.x ?? 1, sy: m.scale?.y ?? 1, scaled: false, faded: false });
    const n = this.home.r / 118;
    if ((this.scale.x !== n || this.scale.y !== n || b.scaled) && m.scale) { b.scaled = true; m.scale.set(b.sx * this.scale.x / n, b.sy * this.scale.y / n); }
    const a = this.visible === false ? 0 : this.alpha;
    if (a !== 1 || b.faded) {
      b.faded = true;
      // The token's own alpha as Foundry would set it now (a revealed token's changes as it comes into sight).
      let base = 1; try { base = Number(T?._getTargetAlpha?.() ?? 1); } catch { base = 1; }
      if (!Number.isFinite(base)) base = 1;
      if (T && "alpha" in T) T.alpha = base * a;
      m.alpha = (Number(T?.document?.alpha ?? 1) || 1) * a;
    }
  }
  restore() {
    const m = meshOf(this.token), b = this.base, T = this.token;
    this.base = null;
    if (!m || !b) return;
    if (b.scaled && m.scale) m.scale.set(b.sx, b.sy);
    if (b.faded) {
      let base = 1; try { base = Number(T?._getTargetAlpha?.() ?? 1); } catch { base = 1; }
      if (T && "alpha" in T) T.alpha = Number.isFinite(base) ? base : 1;
      m.alpha = Number(T?.document?.alpha ?? 1) || 1;
    }
    // Let Foundry lay the token out again from its document.
    try { T?.renderFlags?.set?.({ refreshMesh: true, refreshState: true }); } catch { /* older core */ }
  }
}

/**
 * 0.16.1: the stage's resting place, the middle of the screen (Foundry's Canvas#_onResize sets stage.position to half the
 * renderer's screen). Without a renderer to ask, the position less the nudge laid on it last.
 */
export function stageCentre(st, was = { x: 0, y: 0 }) {
  const d = canvas.screenDimensions, sc = canvas.app?.renderer?.screen;
  const w = Number(d?.[0]) || Number(sc?.width), h = Number(d?.[1]) || Number(sc?.height);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return { x: w / 2, y: h / 2 };
  return { x: (Number(st?.position?.x) || 0) - (was.x || 0), y: (Number(st?.position?.y) || 0) - (was.y || 0) };
}

/** A part no token plays: drawn nowhere (its home is far off the map). */
export const phantom = (frame) => new Ref(null, { x: 1e5, y: 1e5 }, 55, frame);

/** The stage a look draws on, laid over the canvas. */
export class LiveStage {
  /**
   * B: the moments bundle (B.Stage is the review stage kit). frame: frameFor(...). cast: { key: Ref } for st.token().
   * anchor: the token whose height the floor layer takes. glow: draw the two glow layers (off for a test or a dry build).
   */
  constructor(B, { frame, cast = {}, anchor = null, glow = true, elevation = null } = {}) {
    const S = B.Stage.Stage.prototype;
    this.live = true; this.B = B;
    // A light (additive or screen) copy of a real token's picture is drawn from the picture's outline (rim.js), so it is a
    // glow round the art, never a solid tinted copy showing through a transparent token. Dark copies keep the picture.
    this.rims = new Map(); this.edges = new Map();
    this.sprite = (t, layer, o = {}) => S.sprite.call(this, (o.add || o.screen) && this.isTokenPicture(t) ? this.rimOf(t) : t, layer, o);
    this.size = S.size; this.bolt = S.bolt;
    this.frame = frame; this.k = frame.k; this.cast = cast; this.toks = {}; this.refs = [];
    this.zoom = 1; this.world = { scale: pt(1, 1), pivot: pt(0, 0), position: pt(0, 0), addChild: (c) => this.front.addChild(c) };
    this.bloom = { alpha: GLOW[0].alpha }; this.bloom2 = { alpha: GLOW[1].alpha };
    // The review stage's token container: the tokens are the scene's own here, so adding to it is a no-op.
    this.tokens = { addChild: (c) => c, removeChild: (c) => c, children: [] };
    this.dimV = 0; this.shakeAmp = 0; this.shakeS = 0; this.focus = { x: 480, y: 270 };
    this.back = spawnBack(anchor); this.front = spawn();
    if (elevation != null && Number.isFinite(Number(elevation))) this.back.elevation = Number(elevation);
    for (const c of [this.back, this.front]) { c.position.set(frame.origin.x, frame.origin.y); c.scale.set(frame.k, frame.k); }
    // Under the tokens: the dark wash (st.dim), the floor's own additive light (groundU), ink (groundN), light (groundA).
    this.wash = new PIXI.Sprite(B.Stage.T.soft()); this.wash.anchor.set(0.5); this.wash.tint = 0x0a0c14; this.wash.alpha = 0;
    this.groundU = new PIXI.Container(); this.groundN = new PIXI.Container(); this.groundA = new PIXI.Container();
    this.back.addChild(this.wash, this.groundU, this.groundN, this.groundA);
    this.fxN = new PIXI.Container(); this.fxA = new PIXI.Container();
    this.front.addChild(this.fxN, this.fxA);
    this.glows = [];
    const R = canvas.app?.renderer;
    if (glow && R && PIXI.RenderTexture?.create) {
      for (const g of GLOW) {
        const { width, height } = glowSize(g);
        const rt = PIXI.RenderTexture.create({ width, height, resolution: 1 }), rt2 = PIXI.RenderTexture.create({ width, height, resolution: 1 });
        const src = new PIXI.Sprite(rt), blur = new PIXI.BlurFilter(g.blur, g.quality); blur.resolution = 1; src.filters = [blur];
        const out = new PIXI.Sprite(rt2); out.blendMode = PIXI.BLEND_MODES.ADD; out.alpha = g.alpha; out.scale.set(1 / g.scale);
        this.front.addChild(out);
        this.glows.push({ g, rt, rt2, src, out, m: new PIXI.Matrix() });
      }
    }
    this.drawn = 0;
  }
  token(key, ch, col, x, y, r = 54) {
    const ref = this.cast[key] ?? phantom(this.frame);
    this.toks[key] = ref; if (!this.refs.includes(ref)) this.refs.push(ref);
    return ref;
  }
  /** Whether a texture is one of the real tokens' pictures this stage plays with. */
  isTokenPicture(t) { return !!t && t !== PIXI.Texture?.EMPTY && (this.refs.some((r) => r.token && r.texture === t) || (canvas.tokens?.placeables ?? []).some((k) => k?.mesh?.texture === t)); }
  /** The outline texture of a token's picture, worked out once for this beat. */
  rimOf(t) { if (!this.rims.has(t)) this.rims.set(t, rimTexture(t)); return this.rims.get(t); }
  /** The page kit's outer rim of a token's picture (X3.edgeOut): its outline. */
  rimOut(t) { return this.rimOf(t); }
  /** The page kit's lit inner edge facing a light at angle ang (X3.edgeIn), one of 16 directions, worked out once a beat. */
  rimIn(t, ang = 0) {
    const b = ((Math.round((Number(ang) || 0) / (Math.PI * 2) * 16) % 16) + 16) % 16, key = `in${b}`;
    let m = this.edges.get(t); if (!m) this.edges.set(t, (m = new Map()));
    if (!m.has(key)) m.set(key, edgeInTexture(t, b / 16 * Math.PI * 2));
    return m.get(key);
  }
  dim(v) { this.dimV = v; }
  ripple() { /* the map ripple is left out on the canvas: too costly for what it adds (as in every earlier port) */ }
  shake(amp, s) { this.shakeAmp = amp; this.shakeS = s; }
  /** After the look drew a frame: token writes, the dark wash, the glow, the camera nudge. glow false keeps last frame's. */
  frameDone({ apply = false, glow = true, shake = true } = {}) {
    if (apply) for (const r of this.refs) r.apply();
    const f = this.focus ?? { x: 480, y: 270 };
    this.wash.position.set(f.x, f.y); this.wash.width = this.wash.height = 1500; this.wash.alpha = Math.min(0.55, 0.35 * Math.max(0, this.dimV));
    if (glow && this.glows.length) {
      const R = canvas.app.renderer, x0 = f.x - 480, y0 = f.y - 270;
      for (const L of this.glows) {
        if (L.rt.destroyed) continue;
        const q = L.g.scale; L.m.set(q, 0, 0, q, -x0 * q, -y0 * q); L.out.position.set(x0, y0);
        try { R.render(this.fxA, { renderTexture: L.rt, clear: true, transform: L.m }); R.render(L.src, { renderTexture: L.rt2, clear: true }); } catch { /* a lost context: no glow this frame */ }
      }
      // Rendering the layer on its own reset its world transform: lay it back under its parent for this frame.
      try { this.fxA.updateTransform?.(); } catch { /* next frame */ }
    }
    this.drawn++;
    const px = shake ? capShake(this.shakeAmp, this.k) : 0;
    this.nudge(px ? Math.sin(this.shakeS * 93) * px : 0, px ? Math.cos(this.shakeS * 71) * px * 0.7 : 0);
  }
  /**
   * 0.16.1: the camera nudge is laid on the stage's centre as Foundry has it now (it puts the stage at the middle of the
   * screen on every resize), never on a position kept from when the light began, so a resize during a held light leaves
   * the map centred. The stage is written only while it shakes, and once more to settle it when the shake ends.
   */
  nudge(dx, dy) {
    const st = canvas.stage;
    if (!st?.position) return;
    const was = this.shook ?? { x: 0, y: 0 };
    if (!dx && !dy && !was.x && !was.y) return;
    const c = stageCentre(st, was);
    try { st.position.set(c.x + dx, c.y + dy); } catch { return; }
    this.shook = { x: dx, y: dy };
  }
  /** Takes everything down: the containers and their children, the glow textures, the token writes, the shake. */
  destroy() {
    for (const r of this.refs) { try { r.restore(); } catch { /* the token is gone */ } }
    try { this.nudge(0, 0); } catch { /* gone */ }
    for (const L of this.glows) { kill(L.src); try { L.rt.destroy(true); L.rt2.destroy(true); } catch { /* gone */ } }
    this.glows = [];
    for (const t of this.rims.values()) { try { if (t && t !== PIXI.Texture?.EMPTY) t.destroy(true); } catch { /* gone */ } }
    this.rims.clear();
    for (const m of this.edges.values()) for (const t of m.values()) { try { if (t && t !== PIXI.Texture?.EMPTY) t.destroy(true); } catch { /* gone */ } }
    this.edges.clear();
    kill(this.back); kill(this.front);
  }
}
