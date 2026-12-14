import { inv, mul, quadOf, bounds, scaling, type Mat, type Rect } from '../core/geom.ts';

export type Container = BaseNode & ChildrenMixin;

const WRAP_KEY = 'stretch-wrapper';

export const toRect = (r: { x: number; y: number; width: number; height: number }): Rect => ({ x: r.x, y: r.y, w: r.width, h: r.height });

/** Groups and booleans have no coordinate space of their own in Figma. */
export const isPassThrough = (n: BaseNode) => n.type === 'GROUP' || n.type === 'BOOLEAN_OPERATION' || n.type === 'TRANSFORM_GROUP';

/** The space a node's relativeTransform is measured in, as a page matrix. */
export function spaceOf(parent: BaseNode | null): Mat {
  let p = parent;
  while (p && isPassThrough(p)) p = p.parent;
  return p && 'absoluteTransform' in p ? (p.absoluteTransform as Mat) : [[1, 0, 0], [0, 1, 0]];
}

/** Put a node at a page matrix. Its axes must already have unit length in the parent's space. */
export function placeAt(node: SceneNode, page: Mat) {
  (node as LayoutMixin).relativeTransform = mul(inv(spaceOf(node.parent)), page);
}

/** Stretched layers live in a helper frame. Returns the real layer inside it, if this is one. */
export function wrapped(node: BaseNode): (SceneNode & LayoutMixin) | null {
  if (node.type !== 'FRAME' || node.getPluginData(WRAP_KEY) !== '1' || node.children.length !== 1) return null;
  return node.children[0] as SceneNode & LayoutMixin;
}
export const markWrapper = (f: FrameNode) => f.setPluginData(WRAP_KEY, '1');

/** Unit square -> page for one node, along its own (rotated, skewed) axes. */
export function nodeBox(node: SceneNode): Mat {
  const n = (wrapped(node) ?? node) as LayoutMixin;
  return mul(n.absoluteTransform as Mat, scaling(Math.max(n.width, 0.01), Math.max(n.height, 0.01)));
}

export function selectionBox(nodes: readonly SceneNode[]): Mat {
  if (nodes.length === 1) return nodeBox(nodes[0]);
  const r = bounds(nodes.flatMap((n) => quadOf(nodeBox(n))));
  return [[Math.max(r.w, 0.01), 0, r.x], [0, Math.max(r.h, 0.01), r.y]];
}

export function isInInstance(node: SceneNode): boolean {
  for (let p = node.parent; p; p = p.parent) if (p.type === 'INSTANCE') return true;
  return false;
}

/** True when an ancestor crops part of the node, which also crops its exports. */
export function isCropped(node: SceneNode): boolean {
  const b = (node as LayoutMixin).absoluteBoundingBox;
  for (let p = node.parent; p && p.type !== 'PAGE' && p.type !== 'DOCUMENT'; p = p.parent) {
    if (!('clipsContent' in p) || !p.clipsContent) continue;
    const a = p.absoluteBoundingBox;
    if (!a || !b) return true;
    if (b.x < a.x - 0.01 || b.y < a.y - 0.01 || b.x + b.width > a.x + a.width + 0.01 || b.y + b.height > a.y + a.height + 0.01) return true;
  }
  return false;
}

/** Split a matrix into one Figma accepts (unit axes) and the stretch it had to give up. */
export function unitAxes(m: Mat): { unit: Mat; lost: Mat | null } {
  const sx = Math.hypot(m[0][0], m[1][0]), sy = Math.hypot(m[0][1], m[1][1]);
  if (Math.abs(sx - 1) < 1e-4 && Math.abs(sy - 1) < 1e-4) return { unit: m, lost: null };
  const unit = mul(m, scaling(1 / sx, 1 / sy));
  return { unit, lost: mul(m, inv(unit)) };
}

/** Copy a node onto the page where it appears now, and visible. `lost` still has to be applied to it. */
export function detachedCopy(node: SceneNode): { copy: SceneNode; lost: Mat | null } {
  const copy = node.clone();
  const { unit, lost } = unitAxes((node as LayoutMixin).absoluteTransform as Mat);
  figma.currentPage.appendChild(copy);
  copy.visible = true;
  (copy as LayoutMixin).relativeTransform = unit;
  return { copy, lost };
}

/** Nearest place that accepts new layers, plus the index just above `node`. */
export function insertionPoint(node: SceneNode): { parent: Container; index: number } {
  let child: BaseNode = node, parent = node.parent as Container;
  const blocked = (p: BaseNode) => p.type === 'BOOLEAN_OPERATION' || p.type === 'TRANSFORM_GROUP' || p.type === 'INSTANCE' || p.type === 'COMPONENT_SET';
  for (let p: BaseNode | null = node.parent, c: BaseNode = node; p && p.type !== 'DOCUMENT'; c = p, p = p.parent) {
    if (blocked(p)) { child = p; parent = p.parent as Container; }
  }
  return { parent, index: parent.children.indexOf(child as SceneNode) + 1 };
}

/** Page order, bottom to top. Figma reports the selection in click order. */
export function inLayerOrder(nodes: readonly SceneNode[]): SceneNode[] {
  const path = (n: BaseNode): number[] => (n.parent && n.parent.type !== 'DOCUMENT' ? [...path(n.parent), (n.parent as Container).children.indexOf(n as SceneNode)] : []);
  const keyed = nodes.map((n) => ({ n, p: path(n) }));
  keyed.sort((a, b) => {
    for (let i = 0; i < Math.min(a.p.length, b.p.length); i++) if (a.p[i] !== b.p[i]) return a.p[i] - b.p[i];
    return a.p.length - b.p.length;
  });
  return keyed.map((k) => k.n);
}

export const visiblePaints = (p: ReadonlyArray<Paint> | PluginAPI['mixed'] | undefined): Paint[] =>
  Array.isArray(p) ? (p as Paint[]).filter((x) => x.visible !== false && (x.opacity === undefined || x.opacity > 0)) : [];

export const isVectorPaint = (p: Paint) => p.type === 'SOLID' || p.type.startsWith('GRADIENT');
