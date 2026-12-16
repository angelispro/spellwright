// Rims that follow the token's own art (Marshal 0.19.0 and Table Dock 0.16.0; Spellwright and Second Throw 0.19.0 add the lit
// inner edge, edgeInAlpha). The review pages light a
// token by laying a tinted, additive copy of its picture over it or just behind it; their tokens are opaque discs, so that
// reads as a rim. Real tokens are mostly top-down art on a transparent ground, where the same copy shows as a flat tinted
// shape through the gaps. On the canvas a light copy of a real token is drawn instead from an outline of the art: its
// alpha grown a few pixels, softened, minus the art itself, so only a glow round the edge shows and the inside of the art
// (and the middle of any hole in it) stays clear. Worked out once per token per beat, on the CPU, at a small size.

/** The outline's working size (the longer side, in pixels), how far it grows past the art and how soft it is. */
export const RIM = Object.freeze({ size: 128, radius: 5, soft: 3 });

const maxPass = (src, dst, W, H, r, horizontal) => {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let m = 0;
    for (let d = -r; d <= r; d++) {
      const xx = horizontal ? x + d : x, yy = horizontal ? y : y + d;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const v = src[yy * W + xx]; if (v > m) m = v;
    }
    dst[y * W + x] = m;
  }
};
const boxPass = (src, dst, W, H, r, horizontal) => {
  const n = 2 * r + 1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let d = -r; d <= r; d++) {
      const xx = horizontal ? x + d : x, yy = horizontal ? y : y + d;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      s += src[yy * W + xx];
    }
    dst[y * W + x] = s / n;
  }
};

/**
 * Pure. alpha: the art's alpha, w*h values 0-255, row by row. Returns { alpha, width, height, pad }: the outline's alpha
 * (0-255) on a canvas grown by pad on every side, zero wherever the art is solid and in the middle of any wide hole.
 */
export function outlineAlpha(alpha, w, h, r = RIM.radius, soft = RIM.soft) {
  const pad = r + soft, W = w + 2 * pad, H = h + 2 * pad, N = W * H;
  const art = new Float32Array(N), a = new Float32Array(N), b = new Float32Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) art[(y + pad) * W + x + pad] = (alpha[y * w + x] ?? 0) / 255;
  maxPass(art, a, W, H, r, true); maxPass(a, b, W, H, r, false);
  if (soft > 0) { boxPass(b, a, W, H, soft, true); boxPass(a, b, W, H, soft, false); }
  const out = new Uint8ClampedArray(N);
  for (let i = 0; i < N; i++) out[i] = Math.round(255 * Math.max(0, b[i] - art[i]));
  return { alpha: out, width: W, height: H, pad };
}

/**
 * Pure. The page's lit inner edge (tex-3.js X3.edgeIn): a thin band inside the art on the side facing a light at angle ang
 * (radians, 0 = from the right), the art less the art moved d pixels toward the light, softened by one pixel. Same size.
 */
export function edgeInAlpha(alpha, w, h, ang = 0, d = 3) {
  const N = w * h, band = new Float32Array(N), t = new Float32Array(N), dx = Math.round(Math.cos(ang) * d), dy = Math.round(Math.sin(ang) * d);
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : (alpha[y * w + x] ?? 0) / 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) band[y * w + x] = at(x, y) * (1 - at(x + dx, y + dy));
  boxPass(band, t, w, h, 1, true); boxPass(t, band, w, h, 1, false);
  const out = new Uint8ClampedArray(N);
  for (let i = 0; i < N; i++) out[i] = Math.round(255 * Math.min(1, band[i] * at(i % w, Math.floor(i / w)) * 1.6));
  return { alpha: out, width: w, height: h, pad: 0 };
}

/** The token picture's alpha at the working size: { al, w, h, f } (f: working size over full size), or null. */
function alphaOf(tex) {
  const R = globalThis.canvas?.app?.renderer, P = globalThis.PIXI;
  const tw = Number(tex?.width) || 0, th = Number(tex?.height) || 0;
  if (!R?.extract?.pixels || !P?.RenderTexture?.create || !tw || !th || typeof document === "undefined") return null;
  let rt = null, spr = null;
  try {
    const f = Math.min(1, RIM.size / Math.max(tw, th)), w = Math.max(1, Math.round(tw * f)), h = Math.max(1, Math.round(th * f));
    rt = P.RenderTexture.create({ width: w, height: h, resolution: 1 });
    spr = new P.Sprite(tex); spr.width = w; spr.height = h;
    R.render(spr, { renderTexture: rt, clear: true });
    const px = R.extract.pixels(rt), al = new Uint8ClampedArray(w * h);
    for (let i = 0; i < w * h; i++) al[i] = px[i * 4 + 3];
    return { al, w, h, f };
  } finally {
    try { spr?.destroy(); rt?.destroy(true); } catch { /* gone */ }
  }
}
/** A white texture with this alpha; resolution f, so the small canvas stands for the picture at full size. */
function whiteTexture(o, f) {
  const P = globalThis.PIXI, c = document.createElement("canvas"); c.width = o.width; c.height = o.height;
  const g = c.getContext("2d"), img = g.createImageData(o.width, o.height);
  for (let i = 0; i < o.alpha.length; i++) { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255; img.data[i * 4 + 3] = o.alpha[i]; }
  g.putImageData(img, 0, 0);
  return P.Texture.from(c, { resolution: f });
}

/**
 * The outline of a token's picture as a texture the looks can use in place of the picture: same logical size plus the
 * glow's margin, so a copy scaled like the token lines up with it. Nothing (an empty texture) when it cannot be worked out,
 * never the solid picture.
 */
export function rimTexture(tex) {
  const P = globalThis.PIXI;
  try { const a = alphaOf(tex); return a ? whiteTexture(outlineAlpha(a.al, a.w, a.h), a.f) : P?.Texture?.EMPTY ?? null; }
  catch (err) { console.warn("rim | outline failed, drawing no rim:", err); return P?.Texture?.EMPTY ?? null; }
}

/** The lit inner edge of a token's picture facing a light at angle ang, the picture's own size. Empty when it cannot be made. */
export function edgeInTexture(tex, ang = 0) {
  const P = globalThis.PIXI;
  try { const a = alphaOf(tex); return a ? whiteTexture(edgeInAlpha(a.al, a.w, a.h, ang), a.f) : P?.Texture?.EMPTY ?? null; }
  catch (err) { console.warn("rim | inner edge failed, drawing none:", err); return P?.Texture?.EMPTY ?? null; }
}
