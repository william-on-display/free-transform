// Plain-matrix transforms (move, scale, rotate, skew) that leave layers editable.
import { apply, bounds, inv, len, mul, quadOf, rotation, scaling, svd, translate, v, type Mat } from '../core/geom.ts';
import { isPassThrough, isVectorPaint, markWrapper, spaceOf, visiblePaints, wrapped, type Container } from './nodes.ts';

const SHAPES = new Set(['RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'VECTOR', 'LINE']);

/** Apply a page-space matrix. Returns the node that now stands for it (a wrapper may come or go). */
export function transformLive(node: SceneNode, m: Mat): SceneNode {
  if (isPassThrough(node) && 'children' in node) {
    for (const c of [...node.children]) transformLive(c, m);
    return node;
  }
  const space = spaceOf(node.parent);
  const local = mul(inv(space), mul(m, space));
  const inner = wrapped(node);
  if (inner) return place(inner, mul(local, mul((node as FrameNode).relativeTransform as Mat, inner.relativeTransform as Mat)), node as FrameNode);
  return place(node as SceneNode & LayoutMixin, mul(local, (node as LayoutMixin).relativeTransform as Mat), null);
}

/** Give `node` the matrix `t`, measured in the space of its parent (or of its wrapper's parent). */
function place(node: SceneNode & LayoutMixin, t: Mat, wrapper: FrameNode | null): SceneNode {
  const sx = len(v(t[0][0], t[1][0])), sy = len(v(t[0][1], t[1][1]));
  const even = Math.abs(sx / sy - 1) < 1e-4;

  if (even || canResize(node)) {
    if (wrapper) {
      const p = wrapper.parent as Container;
      p.insertChild(p.children.indexOf(wrapper), node);
      wrapper.remove();
    }
    if (Math.abs(sx - 1) > 1e-5 || Math.abs(sy - 1) > 1e-5) {
      // Even scaling also scales type, strokes and radii, like Figma's Scale tool.
      if (even) node.rescale(Math.max(sx, 0.01));
      else node.resize(Math.max(node.width * sx, 0.01), node.type === 'LINE' ? 0 : Math.max(node.height * sy, 0.01));
    }
    node.relativeTransform = [[t[0][0] / sx, t[0][1] / sy, t[0][2]], [t[1][0] / sx, t[1][1] / sy, t[1][2]]];
    return node;
  }

  // Figma cannot stretch text or frames: every transform must have unit-length axes.
  // But a layer rotated inside a *skewed* frame comes out stretched, and
  //   [c c; -s s] * rotate(45deg) = sqrt(2) * diag(c, s)
  // so any stretch is one even rescale plus two matrices Figma does accept.
  const { phi, s1, s2, psi } = svd(t);
  const h = Math.hypot(s1, s2), c = s1 / h, s = s2 / h;
  const outer = mul(rotation(phi), [[c, c, 0], [-s, s, 0]]);
  const turn = rotation(Math.PI / 4 + psi);

  if (!wrapper) {
    const p = node.parent as Container, i = p.children.indexOf(node);
    wrapper = figma.createFrame();
    wrapper.name = node.name;
    wrapper.fills = [];
    wrapper.clipsContent = false;
    markWrapper(wrapper);
    p.insertChild(i, wrapper);
    const absolute = 'layoutPositioning' in node && node.layoutPositioning === 'ABSOLUTE';
    wrapper.appendChild(node);
    if (absolute) wrapper.layoutPositioning = 'ABSOLUTE';
  }
  node.rescale(Math.max(h / Math.SQRT2, 0.01));
  // Size the frame to hold its tilted layer, then line the layer up with the target.
  const r = bounds(quadOf(mul(turn, scaling(node.width, node.height))));
  wrapper.resizeWithoutConstraints(Math.max(r.w, 0.01), Math.max(r.h, 0.01));
  node.relativeTransform = mul(translate(-r.x, -r.y), turn);
  const at = apply(mul(outer, node.relativeTransform as Mat), v(0, 0));
  wrapper.relativeTransform = [[outer[0][0], outer[0][1], t[0][2] - at.x], [outer[1][0], outer[1][1], t[1][2] - at.y]];
  return wrapper;
}

/** Resizing is an exact stretch for simple shapes, unless an image would be re-cropped. */
function canResize(node: SceneNode): boolean {
  return SHAPES.has(node.type) && [...visiblePaints((node as GeometryMixin).fills), ...visiblePaints((node as GeometryMixin).strokes)].every(isVectorPaint);
}
