// Spellwright live engine: the few canvas helpers it needs (after Relics of Barovia 0.4.0's fx/live/lib.js).
export const MOD = "spellwright";
/** The light's layer: high in the interface group, over the tokens' art, names and bars and under the controls (1100),
 * so pings, rulers and cursors stay bright (as Table Dock's spotlight). */
export const FX_Z = 1050;

export function fxLayer() {
  const parent = canvas.interface ?? canvas.stage;
  let c = parent.children.find((ch) => ch.name === "spellwright-fx-layer" && !ch.destroyed);
  if (!c) {
    c = new PIXI.Container();
    c.name = "spellwright-fx-layer";
    c.eventMode = "none";
    c.zIndex = FX_Z;
    parent.addChild(c);
    parent.sortDirty = true;
    parent.sortChildren?.();
  }
  return c;
}
export function spawn() {
  const c = new PIXI.Container();
  c.eventMode = "none";
  fxLayer().addChild(c);
  return c;
}
/** Under the tokens: a container in the primary group, sorted just under them, for the light thrown on the floor. */
export function spawnBack(token) {
  const primary = canvas.primary;
  if (!primary) return spawn();
  const c = new PIXI.Container();
  c.eventMode = "none";
  const tokens = globalThis.foundry?.canvas?.groups?.PrimaryCanvasGroup?.SORT_LAYERS?.TOKENS ?? 700;
  c.elevation = token?.document?.elevation ?? 0;
  c.sortLayer = tokens - 1;
  c.name = "spellwright-fx-floor";
  primary.addChild(c);
  primary.sortDirty = true;
  return c;
}
export function kill(obj) { if (obj && !obj.destroyed) obj.destroy({ children: true }); }
/** How many of Spellwright's live containers are on the canvas now (the leak check counts them). */
export function liveCount() {
  const front = (canvas?.interface ?? canvas?.stage)?.children?.find?.((ch) => ch.name === "spellwright-fx-layer" && !ch.destroyed);
  const floor = (canvas?.primary?.children ?? []).filter((ch) => ch.name === "spellwright-fx-floor" && !ch.destroyed).length;
  return (front?.children?.length ?? 0) + floor;
}
