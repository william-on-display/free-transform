import { about, add, apply, bounds, clamp, homography, len, mapQuad, quadOf, rotation, scale, sub, v, type Rect, type V } from '../core/geom.ts';
import type { SelectionInfo, Tool, ToMain, ToUi } from '../core/protocol.ts';
import { aspectOf, DEFAULT_OPTIONS, initialState, isUnchanged, moveBy, readFields, resolve, writeFields, type Fields, type Options, type TransformState } from '../core/state.ts';
import { fitMesh, makeWarp, movePoint, NO_WARP, PRESETS, pullMesh, type Mesh, type WarpState, type WarpStyle } from '../core/warp.ts';
import { actionFor, dragHandle, dragRotate, HANDLES, handlePoint, isCorner, isUsable, type Keys } from './drag.ts';
import { Painter, warpPicture, type Sprite } from './gl.ts';
import { ICONS, ROTATE_CURSOR, warpIcon } from './icons.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const send = (m: ToMain) => parent.postMessage({ pluginMessage: m }, '*');
const mac = /Mac/.test(navigator.platform);
const CMD = mac ? '⌘' : 'Ctrl', ALT = mac ? '⌥' : 'Alt';
const DEG = 180 / Math.PI;

const stage = $('stage'), overlay = $<HTMLCanvasElement>('overlay'), ctx = overlay.getContext('2d')!;
const painter = new Painter($<HTMLCanvasElement>('gl'));

let info: SelectionInfo | null = null;
let state: TransformState = initialState([[1, 0, 0], [0, 1, 0]]);
let options: Options = { ...DEFAULT_OPTIONS };
let tool: Tool = 'free';
let ref: V = v(0.5, 0.5);
let sprites: Sprite[] = [];
let applying = false;
let error = '';
/** Page position of the stage's top-left corner, and screen pixels per unit. */
let view = { x: 0, y: 0, zoom: 1 };
let hover: Target = { kind: 'none' };

// ---- Undo ---------------------------------------------------------------------------

let past: TransformState[] = [], future: TransformState[] = [];

/** Record the current state before changing it. Call once per gesture. */
function checkpoint() {
  if (past[past.length - 1] !== state) past.push(state);
  if (past.length > 200) past.shift();
  future = [];
}
function step(from: TransformState[], to: TransformState[]) {
  const s = from.pop();
  if (!s) return;
  to.push(state);
  set(s);
}
function set(s: TransformState) {
  state = s;
  error = '';
  refresh();
}
/** Accept a new state only if its box is still a shape we can map onto. */
function attempt(s: TransformState) { if (isUsable(s.quad)) set(s); }
function commit(s: TransformState) {
  if (!info || !isUsable(s.quad)) { refresh(); return; }
  checkpoint();
  set(s);
}

// ---- Stage ----------------------------------------------------------------------------

const toScreen = (p: V): V => v((p.x - view.x) * view.zoom, (p.y - view.y) * view.zoom);
const toPage = (p: V): V => v(p.x / view.zoom + view.x, p.y / view.zoom + view.y);

function fit() {
  if (!info) return;
  const b = bounds([...quadOf(info.box), ...outline()]);
  const w = stage.clientWidth, h = stage.clientHeight;
  const zoom = clamp(Math.min((w * 0.62) / Math.max(b.w, 1), ((h - 110) * 0.68) / Math.max(b.h, 1)), 0.005, 16);
  view = { zoom, x: b.x + b.w / 2 - w / 2 / zoom, y: b.y + b.h / 2 - (h - 40) / 2 / zoom };
  refresh();
}

function zoomAt(p: V, k: number) {
  const before = toPage(p), zoom = clamp(view.zoom * k, 0.005, 64);
  view = { zoom, x: before.x - p.x / zoom, y: before.y - p.y / zoom };
  refresh();
}

/** Edge of the warped box, in page units. */
function outline(): V[] {
  if (!info) return [];
  const { to } = surface(), out: V[] = [], N = 24;
  for (let i = 0; i < N; i++) out.push(to(v(i / N, 0)));
  for (let i = 0; i < N; i++) out.push(to(v(1, i / N)));
  for (let i = 0; i < N; i++) out.push(to(v(1 - i / N, 1)));
  for (let i = 0; i < N; i++) out.push(to(v(0, 1 - i / N)));
  return out;
}

/** Box space to page, with and without the warp. */
function surface() {
  const warp = info ? makeWarp(state.warp, aspectOf(info.box)) : null, h = homography(state.quad);
  return { to: warp ? (p: V) => h.to(warp(p)) : h.to, plain: h };
}

let queued = false;
function refresh() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; paint(); syncPanel(); });
}

function paint() {
  const dpr = devicePixelRatio || 1, w = stage.clientWidth, h = stage.clientHeight;
  for (const c of [painter.canvas, overlay]) {
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  }
  painter.clear();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!info) return;
  const { map } = resolve(info.box, state);
  const seen: Rect = { x: view.x, y: view.y, w: w / view.zoom, h: h / view.zoom };
  for (const s of sprites) painter.draw(s, painter.mesh(s, map), seen);

  const css = getComputedStyle(document.documentElement), brand = css.getPropertyValue('--brand').trim() || '#0d99ff';
  const path = (pts: V[], close = false) => {
    ctx.beginPath();
    pts.map(toScreen).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (close) ctx.closePath();
    ctx.stroke();
  };
  ctx.strokeStyle = brand;
  ctx.lineWidth = 1;
  if (!isUnchanged(info.box, state)) {
    ctx.globalAlpha = 0.35;
    ctx.setLineDash([3, 3]);
    path(quadOf(info.box), true);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  if (tool === 'warp') paintWarp(path, brand); else paintBox(path, brand);
}

function knob(p: V, brand: string, round = false, big = false) {
  const r = big ? 5 : 4;
  ctx.beginPath();
  if (round) ctx.arc(p.x, p.y, r - 0.5, 0, 7); else ctx.rect(p.x - r + 0.5, p.y - r + 0.5, r * 2 - 1, r * 2 - 1);
  ctx.fillStyle = big ? brand : '#fff';
  ctx.strokeStyle = big ? '#fff' : brand;
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = brand;
}

function paintBox(path: (p: V[], c?: boolean) => void, brand: string) {
  if (state.warp.style !== 'none') { ctx.globalAlpha = 0.5; path(outline(), true); ctx.globalAlpha = 1; }
  path(state.quad, true);
  HANDLES.forEach((_, i) => knob(toScreen(handlePoint(state.quad, i)), brand, false, hover.kind === 'handle' && hover.i === i));
  const c = toScreen(homography(state.quad).to(ref));
  ctx.lineWidth = 3;
  for (const pass of ['#fff', brand]) {
    ctx.strokeStyle = pass;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 4, 0, 7);
    ctx.moveTo(c.x - 7, c.y); ctx.lineTo(c.x + 7, c.y);
    ctx.moveTo(c.x, c.y - 7); ctx.lineTo(c.x, c.y + 7);
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

function paintWarp(path: (p: V[], c?: boolean) => void, brand: string) {
  const { to, plain } = surface(), mesh = state.warp.style === 'custom' ? state.warp.mesh : null;
  const cells = mesh?.kind === 'grid' ? mesh.n - 1 : 3, N = 40;
  for (let k = 0; k <= cells; k++) {
    ctx.globalAlpha = k === 0 || k === cells ? 1 : 0.45;
    path(Array.from({ length: N + 1 }, (_, i) => to(v(i / N, k / cells))));
    path(Array.from({ length: N + 1 }, (_, i) => to(v(k / cells, i / N))));
  }
  ctx.globalAlpha = 1;
  if (!mesh) return;
  const pts = mesh.pts.map((p) => plain.to(p));
  if (mesh.kind === 'bezier') {
    for (const [a, b] of [[0, 1], [0, 4], [3, 2], [3, 7], [12, 13], [12, 8], [15, 14], [15, 11]]) path([pts[a], pts[b]]);
  }
  pts.forEach((p, i) => {
    if (!shown(mesh, i)) return;
    knob(toScreen(p), brand, mesh.kind === 'bezier' && !isBezierCorner(i), hover.kind === 'point' && hover.i === i);
  });
}
const isBezierCorner = (i: number) => i === 0 || i === 3 || i === 12 || i === 15;
/** The four inner Bezier points sit off the surface; dragging the artwork covers them. */
const shown = (m: Mesh, i: number) => m.kind === 'grid' || ![5, 6, 9, 10].includes(i);

// ---- Pointer -----------------------------------------------------------------------------

type Target = { kind: 'none' | 'inside' | 'outside' | 'ref' } | { kind: 'handle' | 'point'; i: number } | { kind: 'mesh'; at: V };

const inTriangle = (p: V, a: V, b: V, c: V): [number, number] | null => {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d = ab.x * ac.y - ab.y * ac.x;
  if (Math.abs(d) < 1e-12) return null;
  const s = (ap.x * ac.y - ap.y * ac.x) / d, t = (ab.x * ap.y - ab.y * ap.x) / d;
  return s >= 0 && t >= 0 && s + t <= 1 ? [s, t] : null;
};

/** Which spot of the warped surface is under this page point? */
function surfaceAt(p: V): V | null {
  const { to } = surface(), N = 20;
  for (let j = N - 1; j >= 0; j--) for (let i = 0; i < N; i++) {
    const a = to(v(i / N, j / N)), b = to(v((i + 1) / N, j / N)), c = to(v(i / N, (j + 1) / N)), d = to(v((i + 1) / N, (j + 1) / N));
    const one = inTriangle(p, a, b, c);
    if (one) return v((i + one[0]) / N, (j + one[1]) / N);
    const two = inTriangle(p, d, c, b);
    if (two) return v((i + 1 - two[0]) / N, (j + 1 - two[1]) / N);
  }
  return null;
}

function hit(s: V): Target {
  if (!info) return { kind: 'none' };
  const p = toPage(s), reach = (q: V, r = 9) => len(sub(toScreen(q), s)) < r;
  if (tool === 'warp') {
    const mesh = state.warp.style === 'custom' ? state.warp.mesh : null, h = homography(state.quad);
    if (mesh) for (let i = 0; i < mesh.pts.length; i++) if (shown(mesh, i) && reach(h.to(mesh.pts[i]))) return { kind: 'point', i };
    const at = surfaceAt(p);
    return at ? { kind: 'mesh', at } : { kind: 'none' };
  }
  for (let i = 0; i < HANDLES.length; i++) if (reach(handlePoint(state.quad, i))) return { kind: 'handle', i };
  if (reach(homography(state.quad).to(ref), 8)) return { kind: 'ref' };
  // Anywhere along a side works as that side's handle.
  const u = homography(state.quad).from(p), inside = u.x >= 0 && u.x <= 1 && u.y >= 0 && u.y <= 1;
  for (let e = 0; e < 4; e++) {
    const a = toScreen(state.quad[e]), b = toScreen(state.quad[(e + 1) % 4]), d = sub(b, a), t = ((s.x - a.x) * d.x + (s.y - a.y) * d.y) / (d.x * d.x + d.y * d.y || 1);
    if (t > 0 && t < 1 && len(sub(s, add(a, scale(d, t)))) < 5) return { kind: 'handle', i: 4 + e };
  }
  return { kind: inside ? 'inside' : 'outside' };
}

const keysOf = (e: PointerEvent | KeyboardEvent): Keys => ({ shift: e.shiftKey, alt: e.altKey, cmd: e.metaKey || e.ctrlKey });
const local = (e: MouseEvent): V => { const r = stage.getBoundingClientRect(); return v(e.clientX - r.left, e.clientY - r.top); };

function cursorFor(t: Target, k: Keys): string {
  if (spaceDown) return 'grab';
  switch (t.kind) {
    case 'handle': {
      const a = actionFor(tool, t.i, k), q = state.quad;
      if (a === 'distort' || a === 'edge') return 'crosshair';
      const c = handlePoint(q, t.i);
      let d: V;
      if (a === 'scale') d = sub(c, homography(q).to(v(0.5, 0.5)));
      else d = isCorner(t.i) ? v(1, 0) : sub(q[(t.i - 4 + 1) % 4], q[t.i - 4]);
      const deg = ((Math.atan2(d.y, d.x) * DEG) % 180 + 180) % 180;
      return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(deg / 45) % 4];
    }
    case 'outside': return ROTATE_CURSOR;
    case 'inside': case 'ref': case 'point': return 'move';
    case 'mesh': return 'grab';
    default: return 'default';
  }
}

interface Drag { target: Target; from: V; start: TransformState; mesh: Mesh | null; view: typeof view | null; last: V; moved: boolean; ref: V }
let drag: Drag | null = null;
let spaceDown = false;

stage.addEventListener('pointerdown', (e) => {
  if (!info || applying || (e.target as Element).closest('button')) return;
  (document.activeElement as HTMLElement | null)?.blur?.();
  stage.focus({ preventScroll: true });
  const s = local(e), pan = e.button === 1 || spaceDown;
  if (e.button > 1) return;
  const target = hit(s);
  if (!pan && target.kind === 'none') return;
  stage.setPointerCapture(e.pointerId);
  drag = { target, from: pan ? s : toPage(s), start: state, mesh: null, view: pan ? { ...view } : null, last: s, moved: false, ref };
  if (target.kind === 'mesh' || target.kind === 'point') drag.mesh = currentMesh();
  stage.style.cursor = pan || target.kind === 'mesh' ? 'grabbing' : stage.style.cursor;
});

stage.addEventListener('pointermove', (e) => {
  const s = local(e), k = keysOf(e);
  if (!drag) {
    const t = hit(s);
    if (t.kind !== hover.kind || ('i' in t && 'i' in hover && t.i !== hover.i)) { hover = t; refresh(); }
    stage.style.cursor = cursorFor(t, k);
    return;
  }
  if (!drag.moved && len(sub(s, drag.last)) < 2) return;
  if (!drag.moved) {
    drag.moved = true;
    if (!drag.view && drag.target.kind !== 'ref') checkpoint();
  }
  drag.last = s;
  moveDrag(k);
});

function moveDrag(k: Keys) {
  if (!drag || !drag.moved) return;
  const { target: t, start } = drag;
  if (drag.view) {
    const d = sub(drag.last, drag.from);
    view = { ...view, x: drag.view.x - d.x / view.zoom, y: drag.view.y - d.y / view.zoom };
    refresh();
    return;
  }
  const p = toPage(drag.last);
  let d = sub(p, drag.from);
  switch (t.kind) {
    case 'handle': attempt(dragHandle(start, t.i, d, actionFor(tool, t.i, k), k, ref)); break;
    case 'outside': attempt(dragRotate(start, drag.from, p, k, ref)); break;
    case 'inside':
      if (k.shift) d = Math.abs(d.x) > Math.abs(d.y) ? v(d.x, 0) : v(0, d.y);
      attempt(moveBy(start, d));
      break;
    case 'ref': {
      const u = homography(state.quad).from(p);
      // Snap to the nine standard points.
      const snap = [0, 0.5, 1].flatMap((y) => [0, 0.5, 1].map((x) => v(x, y))).find((g) => len(sub(toScreen(homography(state.quad).to(g)), drag!.last)) < 8);
      ref = snap ?? v(clamp(u.x, -0.5, 1.5), clamp(u.y, -0.5, 1.5));
      refresh();
      break;
    }
    case 'mesh': case 'point': {
      const h = homography(start.quad), step = sub(h.from(p), h.from(drag.from)), mesh = drag.mesh!;
      const next = t.kind === 'mesh' ? pullMesh(mesh, t.at, step) : movePoint(mesh, t.i, step);
      set({ ...start, warp: { ...start.warp, style: 'custom', mesh: next } });
      break;
    }
  }
}

function endDrag(e: PointerEvent) {
  if (!drag) return;
  drag = null;
  stage.style.cursor = cursorFor(hit(local(e)), keysOf(e));
}
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
stage.addEventListener('dblclick', (e) => { if (hit(local(e)).kind === 'ref') { ref = v(0.5, 0.5); refresh(); } });
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) zoomAt(local(e), Math.exp(-e.deltaY * 0.01));
  else { view = { ...view, x: view.x + e.deltaX / view.zoom, y: view.y + e.deltaY / view.zoom }; refresh(); }
}, { passive: false });

// ---- Keyboard ------------------------------------------------------------------------------

const TOOLS: [Tool, string, string][] = [['free', 'Free', 'V'], ['skew', 'Skew', 'K'], ['distort', 'Distort', 'D'], ['perspective', 'Perspective', 'P'], ['warp', 'Warp', 'W']];

addEventListener('keydown', (e) => {
  const typing = (e.target as Element).matches?.('input:not([type=range]):not([type=checkbox]), select');
  const cmd = e.metaKey || e.ctrlKey;
  if (drag) { moveDrag(keysOf(e)); if (e.key !== 'Escape') return; }
  if (e.key === 'Enter' && cmd) { e.preventDefault(); applyNow(true); return; }
  if (typing) return;
  if (cmd && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) step(future, past); else step(past, future);
    return;
  }
  if (cmd) return;
  const arrow = { ArrowLeft: v(-1, 0), ArrowRight: v(1, 0), ArrowUp: v(0, -1), ArrowDown: v(0, 1) }[e.key];
  if (arrow && info && !(e.target as Element).matches?.('input')) {
    e.preventDefault();
    commit(moveBy(state, scale(arrow, e.shiftKey ? 10 : 1)));
    return;
  }
  if (e.key === 'Enter' && !(e.target as Element).matches?.('button')) { e.preventDefault(); applyNow(false); return; }
  if (e.key === 'Escape') {
    if (drag) { const s = drag.start; drag = null; set(s); }
    else if (info && !isFresh()) reset();
    else send({ type: 'close' });
    return;
  }
  if (e.key === ' ' && !(e.target as Element).matches?.('button, input')) { e.preventDefault(); spaceDown = true; stage.style.cursor = 'grab'; return; }
  if (e.key === '0') { fit(); return; }
  const t = TOOLS.find(([, , key]) => key.toLowerCase() === e.key.toLowerCase());
  if (t) choose(t[0]);
});
addEventListener('keyup', (e) => {
  if (e.key === ' ') { spaceDown = false; stage.style.cursor = 'default'; }
  if (drag) moveDrag(keysOf(e));
});

// ---- Panel -----------------------------------------------------------------------------------

interface Num { read: () => number; write: (n: number) => void; suffix: string; percentOf?: () => number; perPixel: number; input: HTMLInputElement }
const nums: Num[] = [];

const show = (n: number, suffix: string) => `${+(+n.toFixed(2)).toFixed(2) || 0}${suffix}`;

/** A number box: type, use arrow keys, or drag its label. */
function number(host: HTMLElement, label: string, name: string, n: Omit<Num, 'input'>): Num {
  const box = document.createElement('div'), input = document.createElement('input');
  box.className = 'num';
  box.title = name;
  if (label) {
    const tag = document.createElement('span');
    tag.innerHTML = label;
    box.append(tag);
    let from: { x: number; value: number; start: TransformState } | null = null;
    tag.addEventListener('pointerdown', (e) => { if (!info) return; tag.setPointerCapture(e.pointerId); checkpoint(); from = { x: e.clientX, value: n.read(), start: state }; });
    tag.addEventListener('pointermove', (e) => {
      if (!from) return;
      const before = state;
      state = from.start;
      n.write(Math.round((from.value + (e.clientX - from.x) * n.perPixel * (e.shiftKey ? 10 : 1)) * 100) / 100);
      if (!isUsable(state.quad)) state = before;
      refresh();
    });
    const end = () => { from = null; };
    tag.addEventListener('pointerup', end);
    tag.addEventListener('pointercancel', end);
  }
  input.setAttribute('aria-label', name);
  input.spellcheck = false;
  box.append(input);
  host.append(box);
  const full: Num = { ...n, input };
  const take = () => {
    const raw = input.value.trim().replace(',', '.'), m = /^(-?\d*\.?\d+)\s*(%?)/.exec(raw);
    if (m && info && raw !== show(n.read(), n.suffix)) {
      const value = parseFloat(m[1]) * (m[2] && n.percentOf ? n.percentOf() / 100 : 1), before = state;
      checkpoint();
      n.write(value);
      if (!isUsable(state.quad)) state = before;
    }
    input.value = show(n.read(), n.suffix);
    refresh();
  };
  input.addEventListener('focus', () => requestAnimationFrame(() => input.select()));
  input.addEventListener('blur', take);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { take(); input.select(); }
    if (e.key === 'Escape') { input.value = show(n.read(), n.suffix); input.blur(); }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && info) {
      e.preventDefault();
      const before = state;
      checkpoint();
      n.write(n.read() + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
      if (!isUsable(state.quad)) state = before;
      input.value = show(n.read(), n.suffix);
      refresh();
    }
  });
  nums.push(full);
  return full;
}

const write = (f: Partial<Fields>) => { state = writeFields(state, f, ref); };
const pin = () => homography(state.quad).to(ref);
const start = () => readFields(info ? initialState(info.box) : state);
const angle = (get: (f: Fields) => number, put: (r: number) => Partial<Fields>, limit: number) => ({
  read: () => get(readFields(state)) * DEG,
  write: (n: number) => write(put(clamp(n, -limit, limit) / DEG)),
  suffix: '°', perPixel: 0.5,
});

const place = $('place'), angles = $('angles');
number(place, 'X', 'X of the reference point', { read: () => pin().x - (info?.origin.x ?? 0), write: (n) => { state = moveBy(state, v(n - (pin().x - info!.origin.x), 0)); }, suffix: '', perPixel: 1 });
number(place, 'Y', 'Y of the reference point', { read: () => pin().y - (info?.origin.y ?? 0), write: (n) => { state = moveBy(state, v(0, n - (pin().y - info!.origin.y))); }, suffix: '', perPixel: 1 });
number(place, 'W', 'Width (type 50% to scale)', { read: () => readFields(state).w, write: (n) => { if (n) write({ w: n }); }, suffix: '', perPixel: 1, percentOf: () => start().w });
number(place, 'H', 'Height (type 50% to scale)', { read: () => readFields(state).h, write: (n) => { if (n) write({ h: n }); }, suffix: '', perPixel: 1, percentOf: () => start().h });
const turn = number(angles, ICONS.rotate, 'Rotation', angle((f) => f.rot, (r) => ({ rot: r }), 36000));
turn.read = () => { const d = readFields(state).rot * DEG; return ((((d + 180) % 360) + 360) % 360) - 180; };
number(angles, ICONS.skewH, 'Horizontal skew', angle((f) => f.skewH, (r) => ({ skewH: r }), 85));
number(angles, ICONS.skewV, 'Vertical skew', angle((f) => f.skewV, (r) => ({ skewV: r }), 85));

for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
  const b = document.createElement('button'), at = v(i / 2, j / 2);
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-label', `${['Top', 'Middle', 'Bottom'][j]} ${['left', 'centre', 'right'][i]}`);
  b.onclick = () => { ref = at; refresh(); };
  b.dataset.at = `${at.x},${at.y}`;
  $('ref').append(b);
}

const around = (m: (c: V) => TransformState) => () => { if (info) commit(m(pin())); };
const spin = (r: number) => around((c) => ({ ...state, rot: state.rot + r, quad: mapQuad(state.quad, (p) => apply(about(rotation(r), c), p)) }));
for (const [icon, name, fn] of [
  [ICONS.flipH, 'Flip horizontally', around(() => writeFields(state, { w: -readFields(state).w }, ref))],
  [ICONS.flipV, 'Flip vertically', around(() => writeFields(state, { h: -readFields(state).h }, ref))],
  [ICONS.ccw, 'Rotate 90° anticlockwise', spin(-Math.PI / 2)],
  [ICONS.cw, 'Rotate 90° clockwise', spin(Math.PI / 2)],
] as const) {
  const b = document.createElement('button');
  b.innerHTML = icon;
  b.title = name;
  b.setAttribute('aria-label', name);
  b.onclick = fn;
  $('quick').append(b);
}

// Warp panel

/** The mesh being edited, or one that matches the current preset. */
function currentMesh(): Mesh {
  const w = state.warp;
  if (w.style === 'custom' && w.mesh) return w.mesh;
  return fitMesh('bezier', 4, info ? makeWarp(w, aspectOf(info.box)) : null);
}
const setWarp = (w: Partial<WarpState>) => commit({ ...state, warp: { ...state.warp, ...w } });

for (const [style, name] of [['none', 'None'], ...PRESETS, ['custom', 'Custom']] as [WarpStyle, string][]) {
  const b = document.createElement('button');
  b.setAttribute('role', 'radio');
  b.dataset.style = style;
  b.innerHTML = warpIcon(style) + `<span>${name}</span>`;
  b.onclick = () => {
    if (!info) return;
    if (style === 'none') setWarp({ ...NO_WARP });
    else if (style === 'custom') setWarp({ style, mesh: currentMesh() });
    else setWarp({ style, bend: state.warp.bend || 0.5, mesh: null });
  };
  $('presets').append(b);
}

const sliders: { range: HTMLInputElement; key: 'bend' | 'h' | 'v' }[] = [];
for (const [key, name] of [['bend', 'Bend'], ['h', 'Distort H'], ['v', 'Distort V']] as const) {
  const row = document.createElement('div'), label = document.createElement('label'), range = document.createElement('input');
  row.className = 'slider';
  label.textContent = name;
  label.htmlFor = `s-${key}`;
  Object.assign(range, { type: 'range', min: '-100', max: '100', step: '1', id: `s-${key}` });
  let live = false;
  range.oninput = () => {
    if (!info) return;
    if (!live) { checkpoint(); live = true; }
    let n = +range.value;
    if (Math.abs(n) < 3) n = 0; // Easy to land back on zero.
    set({ ...state, warp: { ...state.warp, [key]: n / 100 } });
  };
  range.onchange = () => { live = false; };
  range.ondblclick = () => setWarp({ [key]: 0 });
  row.append(label, range);
  $('sliders').append(row);
  number(row, '', name, { read: () => state.warp[key] * 100, write: (n) => { state = { ...state, warp: { ...state.warp, [key]: clamp(n, -100, 100) / 100 } }; }, suffix: '%', perPixel: 1 });
  sliders.push({ range, key });
}
for (const b of $('orient').children as unknown as HTMLButtonElement[]) b.onclick = () => setWarp({ vertical: b.dataset.v === '1' });
for (const b of $('mesh').children as unknown as HTMLButtonElement[]) b.onclick = () => {
  if (!info) return;
  const n = +b.dataset.v!, warp = makeWarp(state.warp, aspectOf(info.box));
  setWarp({ mesh: n ? fitMesh('grid', n, warp) : fitMesh('bezier', 4, warp) });
};

// Output panel

for (const id of ['output', 'source', 'resolution'] as const) {
  const el = $<HTMLSelectElement>(id);
  el.onchange = () => { options = { ...options, [id]: id === 'resolution' ? +el.value : el.value } as Options; error = ''; refresh(); };
}
$<HTMLInputElement>('strokes').onchange = (e) => { options = { ...options, outlineStrokes: (e.target as HTMLInputElement).checked }; refresh(); };

const HINTS: Record<Tool, string> = {
  free: `Drag handles to scale, outside to rotate. <kbd>Shift</kbd> proportional, <kbd>${ALT}</kbd> from reference point, <kbd>${CMD}</kbd> distort freely`,
  skew: `Drag a side or corner to slant. <kbd>${ALT}</kbd> slants both sides`,
  distort: `Drag any corner or side freely. <kbd>Shift</kbd> follows an edge, <kbd>${ALT}</kbd> mirrors the opposite side`,
  perspective: 'Drag a corner to add perspective. Drag a side to slant',
  warp: 'Choose a style, or drag anywhere on the artwork to bend it',
};

for (const [id, name, key] of TOOLS) {
  const b = document.createElement('button');
  b.innerHTML = ICONS[id] + `<span>${name}</span>`;
  b.title = `${name} (${key})`;
  b.dataset.tool = id;
  b.onclick = () => choose(id);
  $('toolbar').append(b);
}
function choose(t: Tool) { tool = t; hover = { kind: 'none' }; refresh(); }

/** Same as when the layer was opened, whether new or re-edited. */
const isFresh = () => !info || (info.editing ? JSON.stringify(info.editing.state) === JSON.stringify(state) && JSON.stringify(info.editing.options) === JSON.stringify(options) : isUnchanged(info.box, state));

function summary(): string {
  if (!info) return '';
  if (applying) return 'Applying…';
  const { affine } = resolve(info.box, state), n = info.bitmapCount;
  if (isUnchanged(info.box, state) && options.output === 'auto' && !info.editing) return '';
  if (options.output === 'image') return 'Becomes an image';
  if (affine && options.output === 'auto') return 'Layers stay fully editable';
  return n ? `Becomes vector shapes, with ${n === 1 ? '1 image layer' : `${n} image layers`} warped as pixels` : 'Becomes vector shapes';
}

function syncPanel() {
  const checked = (b: Element, on: boolean) => b.setAttribute('aria-checked', String(on));
  for (const n of nums) if (document.activeElement !== n.input) { n.input.value = info ? show(n.read(), n.suffix) : ''; n.input.disabled = !info; }
  for (const b of $('toolbar').children as unknown as HTMLElement[]) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
  for (const b of $('ref').children as unknown as HTMLElement[]) checked(b, b.dataset.at === `${ref.x},${ref.y}`);
  const w = state.warp;
  $('transform').hidden = tool === 'warp';
  $('warp').hidden = tool !== 'warp';
  for (const b of $('presets').children as unknown as HTMLElement[]) checked(b, !!info && b.dataset.style === w.style);
  $('sliders').hidden = w.style === 'none' || w.style === 'custom';
  $('meshbox').hidden = w.style !== 'custom';
  for (const s of sprites.length ? sliders : []) if (document.activeElement !== s.range || drag) s.range.value = String(w[s.key] * 100);
  for (const b of $('orient').children as unknown as HTMLElement[]) checked(b, (b.dataset.v === '1') === w.vertical);
  for (const b of $('mesh').children as unknown as HTMLElement[]) checked(b, +b.dataset.v! === (w.mesh?.kind === 'grid' ? w.mesh.n : 0));

  $<HTMLSelectElement>('output').value = options.output;
  $<HTMLSelectElement>('source').value = options.source;
  $<HTMLSelectElement>('resolution').value = String(options.resolution);
  $<HTMLInputElement>('strokes').checked = options.outlineStrokes;
  const reshapes = !!info && (options.output !== 'auto' || !resolve(info.box, state).affine);
  $('resrow').hidden = !(options.output === 'image' || (reshapes && !!info?.bitmapCount));
  $('strokerow').hidden = !reshapes || options.output === 'image';
  $<HTMLSelectElement>('source').disabled = !!info?.editing;

  $('name').textContent = info ? info.name : 'Free Transform';
  $('restore').hidden = !info?.editing;
  $('hint').innerHTML = info ? HINTS[tool] : '';
  $('zoom').textContent = `${Math.round(view.zoom * 100)}%`;
  $('zoom').hidden = !info;
  $('status').textContent = error || summary();
  $('status').className = error ? 'error' : '';
  const idle = !info || applying || (isFresh() && (!!info.editing || options.output === 'auto'));
  $<HTMLButtonElement>('apply').disabled = idle;
  $<HTMLButtonElement>('reset').disabled = !info || applying || isFresh();
}

function reset() {
  if (!info) return;
  if (info.editing) options = { ...info.editing.options };
  commit(info.editing?.state ?? initialState(info.box));
}
function applyNow(close: boolean) {
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  if (!info || applying || (isFresh() && (info.editing || options.output === 'auto'))) return;
  applying = true;
  error = '';
  refresh();
  send({ type: 'apply', token: info.token, state, options, close });
}
$('reset').onclick = reset;
$('apply').onclick = () => applyNow(false);
$('restore').onclick = () => send({ type: 'restore' });
$('zoom').onclick = fit;

// ---- Window ------------------------------------------------------------------------------------

const grip = $('grip');
grip.addEventListener('pointerdown', (e) => {
  grip.setPointerCapture(e.pointerId);
  const dx = innerWidth - e.clientX, dy = innerHeight - e.clientY;
  const move = (m: PointerEvent) => send({ type: 'resize', w: m.clientX + dx, h: m.clientY + dy });
  grip.addEventListener('pointermove', move);
  grip.addEventListener('lostpointercapture', () => grip.removeEventListener('pointermove', move), { once: true });
});
new ResizeObserver(refresh).observe(stage);

// ---- Messages ------------------------------------------------------------------------------------

async function open(next: SelectionInfo) {
  const loaded = await Promise.all(next.pictures.map((p) => painter.load(p)));
  if (latest !== next) { loaded.forEach((s) => painter.free(s)); return; }
  sprites.forEach((s) => painter.free(s));
  sprites = loaded;
  info = next;
  past = [];
  future = [];
  drag = null;
  error = '';
  ref = v(0.5, 0.5);
  state = next.editing?.state ?? initialState(next.box);
  if (next.editing) {
    options = { ...next.editing.options };
    if (state.warp.style !== 'none') tool = 'warp';
  }
  document.body.classList.remove('loading');
  $('empty').hidden = true;
  fit();
}

let latest: SelectionInfo | null = null;

onmessage = async (e: MessageEvent) => {
  const m = e.data?.pluginMessage as ToUi | undefined;
  if (!m) return;
  switch (m.type) {
    case 'setup': tool = m.tool; options = m.options; refresh(); break;
    case 'loading': document.body.classList.add('loading'); break;
    case 'empty':
      latest = info = null;
      sprites.forEach((s) => painter.free(s));
      sprites = [];
      document.body.classList.remove('loading');
      $('empty').hidden = false;
      $('empty').firstElementChild!.textContent = m.message;
      refresh();
      break;
    case 'selection':
      latest = m.info;
      try { await open(m.info); } catch (x) { error = `Couldn’t draw the preview: ${(x as Error).message}`; refresh(); }
      break;
    case 'raster':
      try {
        const { map } = resolve(m.box, m.state), pre = m.pre;
        send({ type: 'rastered', job: m.job, picture: await warpPicture(m.picture, pre ? (p) => map(apply(pre, p)) : map, m.resolution) });
      } catch (x) {
        send({ type: 'rastered', job: m.job, error: (x as Error).message });
      }
      break;
    case 'finished':
      applying = false;
      error = m.error ?? '';
      refresh();
      break;
  }
};

refresh();
send({ type: 'ready' });
