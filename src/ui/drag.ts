// What each handle does. Pure functions: start state + pointer -> new state.
import { about, add, apply, cross, dot, homography, inv, isConvex, len, mapQuad, quadAffine, rotation, scale, sub, v, type Quad, type V } from '../core/geom.ts';
import type { Tool } from '../core/protocol.ts';
import type { TransformState } from '../core/state.ts';

export interface Keys { shift: boolean; alt: boolean; cmd: boolean }

/** Handles in box space: corners match quad order, then top, right, bottom, left. */
export const HANDLES: V[] = [v(0, 0), v(1, 0), v(1, 1), v(0, 1), v(0.5, 0), v(1, 0.5), v(0.5, 1), v(0, 0.5)];
export const isCorner = (i: number) => i < 4;
/** The two quad corners at either end of an edge handle. */
const ENDS: Record<number, [number, number]> = { 4: [0, 1], 5: [1, 2], 6: [3, 2], 7: [0, 3] };

export function handlePoint(q: Quad, i: number): V {
  if (isCorner(i)) return q[i];
  const [a, b] = ENDS[i];
  return scale(add(q[a], q[b]), 0.5);
}

export type Action = 'scale' | 'skew' | 'distort' | 'perspective' | 'edge';

export function actionFor(tool: Tool, i: number, k: Keys): Action {
  if (tool === 'skew') return 'skew';
  if (tool === 'distort') return isCorner(i) ? 'distort' : 'edge';
  if (tool === 'perspective') return isCorner(i) ? 'perspective' : 'skew';
  if (k.cmd) {
    if (isCorner(i)) return k.shift && k.alt ? 'perspective' : 'distort';
    return k.shift ? 'skew' : 'edge';
  }
  return 'scale';
}

const unit = (a: V): V => scale(a, 1 / (len(a) || 1));
const along = (d: V, axis: V): V => scale(axis, dot(d, axis));

/** Edge directions meeting at a corner, longest pull first. */
function pickEdge(q: Quad, corner: number, d: V): { axis: V; partner: number; far: number } {
  const next = (corner + 1) % 4, prev = (corner + 3) % 4;
  const a = unit(sub(q[next], q[corner])), b = unit(sub(q[prev], q[corner]));
  return Math.abs(dot(d, a)) >= Math.abs(dot(d, b)) ? { axis: a, partner: next, far: prev } : { axis: b, partner: prev, far: next };
}

export function dragHandle(s: TransformState, i: number, d: V, action: Action, k: Keys, ref: V): TransformState {
  const q = s.quad;
  let out: Quad;
  const move = (m: Record<number, V>): Quad => q.map((p, n) => (m[n] ? add(p, m[n]) : p)) as Quad;

  if (action === 'scale') {
    const m = quadAffine(q), n = inv(m), h = HANDLES[i];
    let anchor = v(1 - h.x, 1 - h.y);
    if (k.alt) anchor = ref;
    const to = add(h, sub(apply(n, add(apply(m, h), d)), h));
    const ratio = (t: number, from: number, a: number) => (Math.abs(from - a) < 0.02 ? 1 : (t - a) / (from - a));
    let sx = h.x === 0.5 ? 1 : ratio(to.x, h.x, anchor.x), sy = h.y === 0.5 ? 1 : ratio(to.y, h.y, anchor.y);
    if (k.shift) {
      if (h.x === 0.5) sx = Math.abs(sy);
      else if (h.y === 0.5) sy = Math.abs(sx);
      else {
        // Follow the pointer along the diagonal.
        const a = apply(m, anchor), g = sub(apply(m, h), a), t = dot(sub(add(apply(m, h), d), a), g) / (dot(g, g) || 1);
        sx = sy = t;
      }
    }
    const safe = (t: number) => (Math.abs(t) < 0.01 ? (t < 0 ? -0.01 : 0.01) : t);
    sx = safe(sx); sy = safe(sy);
    out = mapQuad(q, (p) => {
      const u = apply(n, p);
      return apply(m, v(anchor.x + (u.x - anchor.x) * sx, anchor.y + (u.y - anchor.y) * sy));
    });
  } else if (action === 'skew') {
    // A corner slides whichever of its sides runs in the drag direction.
    let ends = ENDS[i];
    if (isCorner(i)) ends = [i, pickEdge(q, i, d).partner];
    const step = along(d, unit(sub(q[ends[1]], q[ends[0]])));
    const other = [0, 1, 2, 3].filter((n) => !ends.includes(n));
    const back = k.alt ? scale(step, -1) : v(0, 0);
    out = move({ [ends[0]]: step, [ends[1]]: step, [other[0]]: back, [other[1]]: back });
  } else if (action === 'edge') {
    const [a, b] = ENDS[i], other = [0, 1, 2, 3].filter((n) => n !== a && n !== b);
    const step = k.shift ? along(d, unit(sub(q[b], q[a]))) : d;
    const back = k.alt ? scale(step, -1) : v(0, 0);
    out = move({ [a]: step, [b]: step, [other[0]]: back, [other[1]]: back });
  } else if (action === 'distort') {
    const step = k.shift ? along(d, pickEdge(q, i, d).axis) : d;
    out = move({ [i]: step, ...(k.alt ? { [(i + 2) % 4]: scale(step, -1) } : {}) });
  } else {
    const { axis, partner } = pickEdge(q, i, d), step = along(d, axis);
    out = move({ [i]: step, [partner]: scale(step, -1) });
  }
  return { ...s, quad: out };
}

export function dragRotate(s: TransformState, from: V, to: V, k: Keys, ref: V): TransformState {
  const c = homography(s.quad).to(ref), a = sub(from, c), b = sub(to, c);
  let turn = Math.atan2(cross(a, b), dot(a, b));
  if (k.shift) {
    const snap = Math.PI / 12;
    turn = Math.round((s.rot + turn) / snap) * snap - s.rot;
  }
  const m = about(rotation(turn), c);
  return { ...s, rot: s.rot + turn, quad: mapQuad(s.quad, (p) => apply(m, p)) };
}

export const isUsable = (q: Quad) => q.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) && isConvex(q);
