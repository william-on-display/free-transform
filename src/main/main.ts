import { add, bounds, clamp, fitAffine, inv, len, mapQuad, mul, quadOf, sub, v, type Mat, type V } from '../core/geom.ts';
import type { Picture, SelectionInfo, Tool, ToMain, ToUi } from '../core/protocol.ts';
import { DEFAULT_OPTIONS, fromRecipe, isUnchanged, resolve, toRecipe, type Options, type Recipe, type TransformState } from '../core/state.ts';
import { convert, convertPixels, countBitmaps, drop, make, render, type Job } from './convert.ts';
import { transformLive } from './live.ts';
import { detachedCopy, inLayerOrder, insertionPoint, isCropped, isInInstance, selectionBox, spaceOf, unitAxes } from './nodes.ts';

const DATA_KEY = 'transform';
const PREVIEW_PIXELS = 1800;
const TOOLS: Tool[] = ['free', 'skew', 'distort', 'perspective', 'warp'];
const REFUSED = new Set(['SECTION', 'SLICE', 'PAGE']);

/** Saved on a result so it can be reopened. Positions are where it was made. */
interface Saved { version: 1; sources: string[]; state: TransformState; options: Options; at: V }
interface Target { nodes: SceneNode[]; box: Mat; result: SceneNode | null; saved: Saved | null; resultAt?: V }

let target: Target | null = null;
let token = 0;
let busy = false;
let uiOpen = false;

const send = (m: ToUi) => { if (uiOpen) figma.ui.postMessage(m); };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---- Reading the selection -------------------------------------------------------

const originOf = (n: SceneNode): V => {
  const b = (n as LayoutMixin).absoluteBoundingBox;
  return b ? v(b.x, b.y) : v(0, 0);
};

async function readTarget(): Promise<Target | string> {
  const nodes = inLayerOrder(figma.currentPage.selection);
  if (!nodes.length) return 'Select a layer to transform';
  if (nodes.some((n) => REFUSED.has(n.type) || !('absoluteTransform' in n))) return 'Sections and slices can’t be transformed. Select the layers inside.';
  if (nodes.length === 1) {
    const saved = await readSaved(nodes[0]);
    if (saved) return saved;
  }
  if (nodes.every((n) => !n.visible)) return 'The selected layer is hidden';
  return { nodes, box: selectionBox(nodes), result: null, saved: null };
}

/** If this layer is an earlier result and its source still exists, reopen it. */
async function readSaved(node: SceneNode): Promise<Target | null> {
  const raw = node.getPluginData(DATA_KEY);
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as Saved;
    if (saved.version !== 1) return null;
    const nodes: SceneNode[] = [];
    for (const id of saved.sources) {
      const n = await figma.getNodeByIdAsync(id);
      if (!n || n.removed || !('absoluteTransform' in n)) return null;
      nodes.push(n as SceneNode);
    }
    // Follow the result if it was moved after it was made.
    const d = sub(originOf(node), saved.at);
    const state = { ...saved.state, quad: mapQuad(saved.state.quad, (p) => add(p, d)) };
    return { nodes, box: selectionBox(nodes), result: node, saved: { ...saved, state }, resultAt: originOf(node) };
  } catch {
    return null;
  }
}

async function preview(nodes: SceneNode[], box: Mat): Promise<Picture[]> {
  const b = bounds(quadOf(box)), out: Picture[] = [];
  const scale = clamp(PREVIEW_PIXELS / Math.max(b.w, b.h, 1), 0.05, 4);
  for (const n of nodes) {
    // A cropped or hidden layer cannot be exported whole in place, so use a short-lived copy.
    const detach = !n.visible || isCropped(n) || !!unitAxes((n as LayoutMixin).absoluteTransform as Mat).lost;
    if (!detach) {
      const p = await render(n, scale, 4000);
      if (p) out.push(p);
      continue;
    }
    const { copy } = detachedCopy(n);
    try {
      const p = await render(copy, scale, 4000);
      if (p) out.push(p);
    } finally {
      copy.remove();
    }
  }
  return out;
}

let shownKey = '';
const selectionKey = () => figma.currentPage.id + figma.currentPage.selection.map((n) => n.id).sort().join();

function targetMoved(): boolean {
  if (!target) return false;
  const { nodes, box, result, resultAt } = target;
  if (nodes.some((n) => n.removed) || (result && result.removed)) return true;
  const now = selectionBox(nodes);
  if (now.some((row, i) => row.some((n, j) => Math.abs(n - box[i][j]) > 0.01))) return true;
  return !!result && len(sub(originOf(result), resultAt!)) > 0.01;
}

async function refresh() {
  if (!uiOpen || busy) return;
  const mine = ++token;
  shownKey = selectionKey();
  send({ type: 'loading' });
  try {
    const t = await readTarget();
    if (mine !== token) return;
    if (typeof t === 'string') {
      target = null;
      send({ type: 'empty', message: t });
      return;
    }
    const pictures = await preview(t.nodes, t.box);
    if (mine !== token) return;
    target = t;
    const space = spaceOf((t.result ?? t.nodes[0]).parent);
    const info: SelectionInfo = {
      token: mine,
      name: t.nodes.length === 1 ? t.nodes[0].name : `${t.nodes.length} layers`,
      box: t.box,
      origin: v(space[0][2], space[1][2]),
      pictures,
      bitmapCount: t.nodes.reduce((n, x) => n + countBitmaps(x, true), 0),
      editing: t.saved ? { state: t.saved.state, options: { ...DEFAULT_OPTIONS, ...t.saved.options } } : null,
    };
    send({ type: 'selection', info });
  } catch (e) {
    if (mine === token) send({ type: 'empty', message: `Couldn’t read this layer: ${message(e)}` });
  }
}

// ---- Applying ----------------------------------------------------------------------

let nextJob = 0;
const waiting = new Map<number, { ok: (p: Picture) => void; fail: (e: Error) => void }>();

const rasterInUi = (box: Mat, state: TransformState, resolution: number) => async (picture: Picture, pre: Mat | null): Promise<Picture> => {
  await ensureUi(false);
  const job = ++nextJob;
  const done = new Promise<Picture>((ok, fail) => waiting.set(job, { ok, fail }));
  send({ type: 'raster', job, picture, pre, box, state, resolution });
  return done;
};

async function applyTransform(t: Target, state: TransformState, options: Options): Promise<SceneNode[]> {
  const { map, affine } = resolve(t.box, state);
  const editing = !!t.result;

  if (affine && options.output === 'auto') {
    // Layers stay live. Work on a copy when the original has to survive, or when
    // it sits inside an instance, where Figma does not let layers move.
    const done = t.nodes.map((n) => {
      const locked = isInInstance(n);
      if (!editing && !locked && options.source !== 'keep') return transformLive(n, affine);
      const out = transformLive(copyBeside(n), affine);
      if (locked && !editing && options.source !== 'keep') n.visible = false;
      return out;
    });
    if (!editing) {
      if (done.length === 1 && isInInstance(t.nodes[0])) remember(done[0], t, state, options);
      return done;
    }
    const spot = placeOf(t);
    const out = done.length > 1 ? [figma.group(done, spot.parent, spot.index)] : done;
    moveTo(out[0], spot);
    t.result!.remove();
    remember(out[0], t, state, options);
    return out;
  }

  const area = bounds(quadOf(t.box));
  const near = fitAffine(map, area);
  const job: Job = {
    map, options,
    tolerance: clamp(Math.max(area.w, area.h) / 8000, 0.03, 0.25),
    magnify: clamp(Math.max(len(v(near[0][0], near[1][0])), len(v(near[0][1], near[1][1]))), 1, 4),
    raster: rasterInUi(t.box, state, options.resolution),
    made: new Set(),
  };
  const parts: SceneNode[] = [];
  const hidden = t.nodes.filter((n) => !n.visible);
  try {
    for (const n of t.nodes) {
      // Sources of an earlier result are hidden; work from a visible copy.
      let from = n;
      if (editing && !n.visible) {
        from = copyBeside(n);
        make(job, from);
      }
      const r = await (options.output === 'image' ? convertPixels(from, job) : convert(from, job));
      if (from !== n) drop(job, from);
      if (r) parts.push(r);
    }
    if (!parts.length) throw new Error('There is nothing visible to transform here');
    const spot = placeOf(t);
    const out = parts.length > 1 ? make(job, figma.group(parts, figma.currentPage)) : parts[0];
    if (parts.length > 1) out.name = t.nodes.map((n) => n.name).slice(0, 2).join(' + ');
    moveTo(out, spot);
    if (editing) t.result!.remove();
    else if (options.source !== 'keep') {
      for (const n of t.nodes) retire(n, options.source === 'delete');
    }
    if (editing || options.source !== 'delete') remember(out, t, state, options);
    return [out];
  } catch (e) {
    for (const n of job.made) if (!n.removed) n.remove();
    for (const n of hidden) if (!n.removed) n.visible = false;
    throw e;
  }
}

function placeOf(t: Target) {
  return insertionPoint(t.result ?? t.nodes[t.nodes.length - 1]);
}

/** Reparent without moving anything on screen. */
function moveTo(node: SceneNode, spot: { parent: BaseNode & ChildrenMixin; index: number }) {
  const at = (node as LayoutMixin).absoluteTransform as Mat;
  spot.parent.insertChild(Math.min(spot.index, spot.parent.children.length), node);
  // In auto layout the result simply takes the original's slot.
  (node as LayoutMixin).relativeTransform = mul(inv(spaceOf(node.parent)), at);
}

function copyBeside(n: SceneNode): SceneNode {
  const copy = n.clone(), { parent, index } = insertionPoint(n);
  const at = (n as LayoutMixin).absoluteTransform as Mat;
  parent.insertChild(index, copy);
  copy.visible = true;
  (copy as LayoutMixin).relativeTransform = mul(inv(spaceOf(parent)), at);
  return copy;
}

function retire(n: SceneNode, remove: boolean) {
  // Never delete a main component: its instances elsewhere depend on it.
  const isMain = n.type === 'COMPONENT' || n.type === 'COMPONENT_SET';
  if (!remove || isMain) { n.visible = false; return; }
  try { n.remove(); } catch { n.visible = false; } // Layers inside instances can only be hidden.
}

function remember(out: SceneNode, t: Target, state: TransformState, options: Options) {
  const saved: Saved = { version: 1, sources: t.nodes.map((n) => n.id), state, options, at: originOf(out) };
  out.setPluginData(DATA_KEY, JSON.stringify(saved));
  out.setRelaunchData({ edit: '' });
}

function explain(e: unknown): string {
  const m = message(e);
  if (/instance/i.test(m)) return 'Figma doesn’t allow this inside an instance. Detach the instance and try again.';
  if (/font/i.test(m)) return 'This text uses a font that isn’t available. Replace the font and try again.';
  return m.replace(/^in \w+: /, '');
}

async function run(t: Target, state: TransformState, options: Options) {
  busy = true;
  try {
    if (isUnchanged(t.box, state) && options.output === 'auto' && !t.result) throw new Error('Nothing to apply yet');
    const out = await applyTransform(t, state, options);
    figma.currentPage.selection = out;
    figma.commitUndo();
    await figma.clientStorage.setAsync('last', { recipe: toRecipe(t.box, state), options });
  } finally {
    busy = false;
  }
}

async function transformAgain() {
  const last = (await figma.clientStorage.getAsync('last')) as { recipe: Recipe; options: Options } | undefined;
  if (!last) throw new Error('Nothing to repeat yet. Apply a transform first.');
  const nodes = inLayerOrder(figma.currentPage.selection);
  if (!nodes.length) throw new Error('Select a layer to transform');
  if (nodes.some((n) => REFUSED.has(n.type))) throw new Error('Sections and slices can’t be transformed');
  // Repeat on the selection as it looks now, even if it came from an earlier transform.
  const t: Target = { nodes, box: selectionBox(nodes), result: null, saved: null };
  await run(t, fromRecipe(t.box, last.recipe), last.options);
}

async function restore() {
  const t = target;
  if (!t || !t.result) return;
  busy = true;
  try {
    for (const n of t.nodes) n.visible = true;
    t.result.remove();
    figma.currentPage.selection = t.nodes;
    figma.commitUndo();
  } finally {
    busy = false;
  }
  await refresh();
}

// ---- Window ------------------------------------------------------------------------

let uiReady: Promise<void> | null = null;
let markReady = () => {};

function ensureUi(visible: boolean, size = { w: 900, h: 620 }): Promise<void> {
  if (!uiReady) {
    uiReady = new Promise((r) => { markReady = r; });
    figma.showUI(__html__, { visible, width: size.w, height: size.h, themeColors: true });
    uiOpen = true;
  }
  return uiReady;
}

async function open(tool: Tool) {
  const [size, options] = await Promise.all([figma.clientStorage.getAsync('size'), figma.clientStorage.getAsync('options')]);
  await ensureUi(true, size);
  send({ type: 'setup', tool, options: { ...DEFAULT_OPTIONS, ...options } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (check: () => boolean) => {
    if (busy) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { if (check()) void refresh(); }, 120);
  };
  const reselected = () => soon(() => selectionKey() !== shownKey);
  figma.on('selectionchange', reselected);
  // Follow the layer if it is moved, resized or undone on the canvas meanwhile.
  const edited = () => soon(() => selectionKey() !== shownKey || targetMoved());
  let page = figma.currentPage;
  page.on('nodechange', edited);
  figma.on('currentpagechange', () => {
    page.off('nodechange', edited);
    page = figma.currentPage;
    page.on('nodechange', edited);
    reselected();
  });
  await refresh();
}

async function onMessage(m: ToMain) {
  switch (m.type) {
    case 'ready': markReady(); break;
    case 'close': figma.closePlugin(); break;
    case 'restore': await restore(); break;
    case 'resize': {
      const size = { w: Math.round(clamp(m.w, 680, 1600)), h: Math.round(clamp(m.h, 460, 1200)) };
      figma.ui.resize(size.w, size.h);
      await figma.clientStorage.setAsync('size', size);
      break;
    }
    case 'rastered': {
      const w = waiting.get(m.job);
      waiting.delete(m.job);
      if (w) m.picture ? w.ok(m.picture) : w.fail(new Error(m.error ?? 'Image warp failed'));
      break;
    }
    case 'apply': {
      if (busy) break;
      if (!target || m.token !== token) { send({ type: 'finished', error: 'The selection changed. Try again.' }); break; }
      try {
        if (target.nodes.some((n) => n.removed) || (target.result && target.result.removed)) throw new Error('The selected layer no longer exists');
        await figma.clientStorage.setAsync('options', m.options);
        await run(target, m.state, m.options);
        if (m.close) { figma.closePlugin('Transform applied'); return; }
        send({ type: 'finished' });
        await refresh();
      } catch (e) {
        send({ type: 'finished', error: explain(e) });
      }
      break;
    }
  }
}

function start() {
  // Hidden originals inside instances must stay readable so results can be re-edited.
  figma.skipInvisibleInstanceChildren = false;
  figma.ui.onmessage = (m: ToMain) => { onMessage(m).catch((e) => figma.notify(explain(e), { error: true })); };
  const command = figma.command;
  if (command === 'again') {
    transformAgain().then(() => figma.closePlugin('Transform repeated'), (e) => figma.closePlugin(explain(e)));
    return;
  }
  // "Edit transform" reopens a result on whichever tool made it.
  const tool = TOOLS.includes(command as Tool) ? (command as Tool) : 'free';
  open(tool).catch((e) => figma.closePlugin(explain(e)));
}

start();
