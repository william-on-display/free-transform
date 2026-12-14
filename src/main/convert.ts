// Rebuilds layers as warped vectors, pixel-warping only what has no outline.
import { apply, fitAffine, inv, mul, scaling, translate, type Mat, type Rect } from '../core/geom.ts';
import { warpNetwork, type Network } from '../core/network.ts';
import type { Picture } from '../core/protocol.ts';
import type { Options } from '../core/state.ts';
import type { Map2 } from '../core/warp.ts';
import { detachedCopy, isVectorPaint, toRect, unitAxes, visiblePaints } from './nodes.ts';

export interface Job {
  map: Map2;
  options: Options;
  tolerance: number;
  /** Warps a picture in the UI, where there is a GPU. */
  raster: (p: Picture, pre: Mat | null) => Promise<Picture>;
  /** How much the transform enlarges things, so pictures are rendered sharp enough. */
  magnify: number;
  /** Everything made along the way, so a failure can clean up. */
  made: Set<SceneNode>;
}

const OUTLINED = new Set(['RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'LINE', 'VECTOR', 'BOOLEAN_OPERATION', 'TEXT', 'TEXT_PATH']);
const CONTAINERS = new Set(['FRAME', 'COMPONENT', 'INSTANCE', 'COMPONENT_SET', 'SLOT']);
const MAX_PIXELS = 4000;

type Look = SceneNode & BlendMixin;

export const make = <T extends SceneNode>(job: Job, n: T): T => { job.made.add(n); return n; };
export const drop = (job: Job, n: SceneNode) => { job.made.delete(n); if (!n.removed) n.remove(); };

/** The same job for a layer that still needs `lost` applied before warping. */
const after = (job: Job, lost: Mat | null): Job => (lost ? { ...job, map: (p) => job.map(apply(lost, p)) } : job);

/** Opacity, blending, effects and masking are carried by the result, not baked into it. */
function copyLook(from: SceneNode, to: SceneNode) {
  const a = from as Look, b = to as Look;
  b.name = a.name;
  if ('opacity' in a) b.opacity = a.opacity;
  if ('blendMode' in a) b.blendMode = a.blendMode;
  if ('effects' in a && a.effects.length) b.effects = a.effects;
  if ('isMask' in a && a.isMask) { b.isMask = true; b.maskType = a.maskType; }
}

function plain(n: SceneNode) {
  const a = n as Look;
  if ('opacity' in a) a.opacity = 1;
  if ('blendMode' in a) a.blendMode = 'NORMAL';
  if ('effects' in a) a.effects = [];
  if ('isMask' in a) a.isMask = false;
}

export function needsPixels(n: SceneNode): boolean {
  if (CONTAINERS.has(n.type) || OUTLINED.has(n.type)) {
    const g = n as SceneNode & GeometryMixin;
    let fills = visiblePaints(g.fills);
    if (n.type === 'TEXT' && g.fills === figma.mixed) fills = n.getStyledTextSegments(['fills']).flatMap((s) => visiblePaints(s.fills));
    return [...fills, ...visiblePaints(g.strokes)].some((p) => !isVectorPaint(p));
  }
  return n.type !== 'GROUP' && n.type !== 'SLICE';
}

export function countBitmaps(n: SceneNode, root = false): number {
  if (!n.visible && !root) return 0;
  const inside = (n.type === 'GROUP' || CONTAINERS.has(n.type)) && 'children' in n ? n.children.reduce((t, c) => t + countBitmaps(c), 0) : 0;
  return inside + (needsPixels(n) ? 1 : 0);
}

/** Warp one layer tree. The result is parented to the page, at its page position. */
export async function convert(node: SceneNode, job: Job): Promise<SceneNode | null> {
  if (!node.visible || node.type === 'SLICE') return null;
  let out: SceneNode | null;
  if (node.type === 'GROUP') out = await container(node, job);
  else if (CONTAINERS.has(node.type)) out = await frame(node as FrameNode, job);
  else if (OUTLINED.has(node.type) && !needsPixels(node)) {
    const { copy, lost } = detachedCopy(node);
    plain(make(job, copy));
    out = await outline(copy, after(job, lost));
  } else return convertPixels(node, job);
  if (out) copyLook(node, out);
  return out;
}

/** Render one layer tree to a picture and warp that instead. */
export async function convertPixels(node: SceneNode, job: Job): Promise<SceneNode | null> {
  if (!node.visible) return null;
  const { copy, lost } = detachedCopy(node);
  plain(make(job, copy));
  const picture = await render(copy, job.options.resolution * job.magnify);
  drop(job, copy);
  if (!picture) return null;
  const warped = await job.raster(picture, lost);
  const r = make(job, figma.createRectangle());
  figma.currentPage.appendChild(r);
  r.resize(Math.max(warped.rect.w, 0.01), Math.max(warped.rect.h, 0.01));
  r.x = warped.rect.x;
  r.y = warped.rect.y;
  r.fills = [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: figma.createImage(warped.bytes).hash }];
  copyLook(node, r);
  return r;
}

/** Export a node along with where its pixels sit on the page. */
export async function render(node: SceneNode, scale: number, maxPixels = MAX_PIXELS): Promise<Picture | null> {
  const b = (node as LayoutMixin).absoluteRenderBounds;
  if (!b || b.width < 0.01 || b.height < 0.01) return null;
  const k = Math.min(scale, maxPixels / Math.max(b.width, b.height));
  const bytes = await (node as ExportMixin).exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: k } });
  // Figma rounds the picture up to whole pixels, so measure what actually came back.
  const u32 = (i: number) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  return { bytes, rect: { x: b.x, y: b.y, w: u32(16) / k, h: u32(20) / k } };
}

function group(nodes: SceneNode[], name: string, job: Job): GroupNode {
  const g = make(job, figma.group(nodes, figma.currentPage));
  g.name = name;
  return g;
}

async function container(node: ChildrenMixin & SceneNode, job: Job): Promise<SceneNode | null> {
  const parts: SceneNode[] = [];
  for (const c of node.children) {
    const r = await convert(c, job);
    if (r) parts.push(r);
  }
  return parts.length ? group(parts, node.name, job) : null;
}

async function frame(node: FrameNode, job: Job): Promise<SceneNode | null> {
  const parts: SceneNode[] = [];
  const push = (n: SceneNode | null) => { if (n) parts.push(n); };
  // Figma draws a frame's fill below its children and its stroke above them.
  if (visiblePaints(node.fills).length) push(await panel(node, 'fills', 'Background', job));

  const kids: SceneNode[] = [];
  const order = 'itemReverseZIndex' in node && node.itemReverseZIndex ? [...node.children].reverse() : node.children;
  for (const c of order) {
    const r = await convert(c, job);
    if (r) kids.push(r);
  }
  if (kids.length) {
    if (node.clipsContent && spills(node)) {
      const mask = await panel(node, 'mask', 'Clip', job);
      if (mask) {
        figma.currentPage.insertChild(figma.currentPage.children.indexOf(kids[0]), mask);
        const g = group([mask, ...kids], 'Content', job);
        (mask as BlendMixin & SceneNode).isMask = true;
        push(g);
      } else parts.push(...kids);
    } else parts.push(...kids);
  }
  if (visiblePaints(node.strokes).length) push(await panel(node, 'strokes', 'Border', job));
  return parts.length ? group(parts, node.name, job) : null;
}

function spills(node: FrameNode): boolean {
  const f = node.absoluteBoundingBox;
  if (!f) return false;
  const radius = [node.topLeftRadius, node.topRightRadius, node.bottomLeftRadius, node.bottomRightRadius].some((r) => r > 0);
  return node.children.some((c) => {
    const r = c.visible && 'absoluteBoundingBox' in c ? c.absoluteBoundingBox : null;
    if (!r) return false;
    const pad = radius ? Math.max(node.topLeftRadius, node.topRightRadius, node.bottomLeftRadius, node.bottomRightRadius) * 0.3 : -0.05;
    return r.x < f.x + pad || r.y < f.y + pad || r.x + r.width > f.x + f.width - pad || r.y + r.height > f.y + f.height - pad;
  });
}

/** A frame's own fill, border or clipping shape, as a warped layer. */
async function panel(node: FrameNode, part: 'fills' | 'strokes' | 'mask', name: string, job: Job): Promise<SceneNode | null> {
  const r = make(job, figma.createRectangle());
  figma.currentPage.appendChild(r);
  r.name = name;
  r.resize(Math.max(node.width, 0.01), Math.max(node.height, 0.01));
  for (const k of ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius', 'cornerSmoothing'] as const) r[k] = node[k];
  r.fills = part === 'fills' ? (node.fills as Paint[]) : part === 'mask' ? [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] : [];
  if (part === 'strokes') {
    r.strokes = node.strokes;
    r.strokeAlign = node.strokeAlign;
    r.dashPattern = node.dashPattern;
    for (const k of ['strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight'] as const) r[k] = node[k];
  }
  const { unit, lost } = unitAxes(node.absoluteTransform as Mat);
  r.relativeTransform = unit;
  const next = after(job, lost);
  if (!needsPixels(r)) return outline(r, next);
  const out = await convertPixels(r, lost ? { ...job, raster: (p) => job.raster(p, lost) } : job);
  drop(job, r);
  return out;
}

/** Consumes `copy` (a bare shape on the page) and returns its warped outline. */
async function outline(copy: SceneNode, job: Job): Promise<SceneNode | null> {
  const name = copy.name;
  let shape: VectorNode;
  try {
    shape = make(job, figma.flatten([copy], figma.currentPage));
    job.made.delete(copy);
  } catch {
    // Nothing to flatten, such as a text layer holding only spaces.
    drop(job, copy);
    return null;
  }
  const hasStroke = visiblePaints(shape.strokes).length > 0 && shape.strokeWeight !== 0;
  let stroke: VectorNode | null = null;
  if (hasStroke && job.options.outlineStrokes) {
    stroke = shape.outlineStroke();
    if (stroke) {
      make(job, stroke);
      figma.currentPage.appendChild(stroke);
      shape.strokes = [];
    }
  }
  const painted = shape.fills === figma.mixed || visiblePaints(shape.fills).length > 0;
  if (stroke && !painted) {
    drop(job, shape);
    await warpVector(stroke, job);
    stroke.name = name;
    return stroke;
  }
  await warpVector(shape, job);
  shape.name = name;
  if (!stroke) return shape;
  await warpVector(stroke, job);
  shape.name = 'Fill';
  stroke.name = 'Stroke';
  return group([shape, stroke], name, job);
}

async function warpVector(node: VectorNode, job: Job) {
  const old = toRect(node.absoluteBoundingBox ?? { x: node.x, y: node.y, width: node.width, height: node.height });
  const { net, box } = warpNetwork(node.vectorNetwork as Network, node.absoluteTransform as Mat, job.map, job.tolerance);
  const repaint = paintMover(job.map, old, box);
  const regions = net.regions ?? [];
  // One look for every region: let the layer own it, so it shows as a normal fill.
  const single = node.fills !== figma.mixed;
  const fills = single ? (node.fills as Paint[]) : null, strokes = node.strokes;
  const fillStyle = single ? (node.fillStyleId as string) : '';
  await node.setVectorNetworkAsync({
    vertices: net.vertices,
    segments: net.segments,
    regions: regions.map((r) => {
      const base = { windingRule: r.windingRule, loops: r.loops };
      if (fills) return base;
      return r.fillStyleId && !hasGradient(r.fills) ? { ...base, fillStyleId: r.fillStyleId } : { ...base, fills: (r.fills ?? []).map(repaint) };
    }),
  } as VectorNetwork);
  node.relativeTransform = translate(box.x, box.y);
  if (fills) {
    if (fillStyle && !hasGradient(fills)) await node.setFillStyleIdAsync(fillStyle);
    else node.fills = fills.map(repaint);
  }
  if (hasGradient(strokes)) node.strokes = strokes.map(repaint);
}

const hasGradient = (p: ReadonlyArray<Paint> | undefined) => !!p && p.some((x) => x.type.startsWith('GRADIENT'));

/** Gradients are stored relative to the layer's bounds; keep them glued to the artwork. */
function paintMover(map: Map2, from: Rect, to: Rect): (p: Paint) => Paint {
  if (from.w < 0.01 || from.h < 0.01 || to.w < 0.01 || to.h < 0.01) return (p) => p;
  const unit = (r: Rect): Mat => mul(translate(r.x, r.y), scaling(r.w, r.h));
  const back = mul(inv(unit(from)), mul(inv(fitAffine(map, from)), unit(to)));
  return (p) => ('gradientTransform' in p ? { ...p, gradientTransform: mul(p.gradientTransform as Mat, back) } : p);
}
