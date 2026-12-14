import { add, apply, bounds, len, scale, sub, type Mat, type Rect, type V } from './geom.ts';
import type { Map2 } from './warp.ts';

// Structural subset of Figma's VectorNetwork, so this file stays testable in Node.
export interface NetVertex { readonly x: number; readonly y: number; readonly strokeCap?: any; readonly strokeJoin?: any; readonly cornerRadius?: number; readonly handleMirroring?: any }
export interface NetSegment { readonly start: number; readonly end: number; readonly tangentStart?: V; readonly tangentEnd?: V }
export interface NetRegion { readonly windingRule: any; readonly loops: ReadonlyArray<ReadonlyArray<number>>; readonly fills?: ReadonlyArray<any>; readonly fillStyleId?: string }
export interface Network { readonly vertices: ReadonlyArray<NetVertex>; readonly segments: ReadonlyArray<NetSegment>; readonly regions?: ReadonlyArray<NetRegion> }

export type Cubic = [V, V, V, V];

const ZERO: V = { x: 0, y: 0 };
const MAX_DEPTH = 7;

export function cubicAt([a, b, c, d]: Cubic, t: number): V {
  const s = 1 - t, k0 = s * s * s, k1 = 3 * s * s * t, k2 = 3 * s * t * t, k3 = t * t * t;
  return { x: k0 * a.x + k1 * b.x + k2 * c.x + k3 * d.x, y: k0 * a.y + k1 * b.y + k2 * c.y + k3 * d.y };
}

export function distToLine(p: V, a: V, b: V): number {
  const d = sub(b, a), l2 = d.x * d.x + d.y * d.y;
  const t = l2 ? Math.min(1, Math.max(0, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2)) : 0;
  return Math.hypot(p.x - a.x - d.x * t, p.y - a.y - d.y * t);
}

/** Distance from p to a cubic: coarse scan, then narrow in on the closest spot. */
export function distToCubic(p: V, c: Cubic): number {
  const N = 16, d = (t: number) => len(sub(cubicAt(c, t), p));
  let best = 0, bd = Infinity;
  for (let i = 0; i <= N; i++) {
    const k = d(i / N);
    if (k < bd) { bd = k; best = i / N; }
  }
  let lo = Math.max(0, best - 1 / N), hi = Math.min(1, best + 1 / N);
  for (let i = 0; i < 7; i++) {
    const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
    if (d(a) < d(b)) hi = b; else lo = a;
  }
  return Math.min(bd, distToLine(p, cubicAt(c, lo), cubicAt(c, hi)));
}

/** Push a cubic through `map`, returning as few cubics as stay within `tol`. */
export function warpCubic(c: Cubic, straight: boolean, map: Map2, tol: number): { cubic: Cubic; straight: boolean }[] {
  const at = (t: number) => map(cubicAt(c, t));
  const out: { cubic: Cubic; straight: boolean }[] = [];
  const SAMPLES = [0.07, 0.2, 0.35, 0.5, 0.65, 0.8, 0.93];
  const walk = (t0: number, t1: number, p0: V, p1: V, depth: number) => {
    const dt = t1 - t0, pts = SAMPLES.map((s) => at(t0 + s * dt));
    if (straight && pts.every((p) => distToLine(p, p0, p1) < tol)) {
      out.push({ cubic: [p0, p0, p1, p1], straight: true });
      return;
    }
    // One-sided derivatives, so a crease in the warp at a split point is not smeared.
    const e = dt * 1e-3;
    const d = (t: number, s: number) => {
      const p = at(t), q = at(t + s * e), r = at(t + s * 2 * e);
      return scale({ x: -3 * p.x + 4 * q.x - r.x, y: -3 * p.y + 4 * q.y - r.y }, s / (2 * e));
    };
    const cubic: Cubic = [p0, add(p0, scale(d(t0, 1), dt / 3)), sub(p1, scale(d(t1, -1), dt / 3)), p1];
    if (depth < MAX_DEPTH && !pts.every((p) => distToCubic(p, cubic) < tol)) {
      const tm = (t0 + t1) / 2, pm = at(tm);
      walk(t0, tm, p0, pm, depth + 1);
      walk(tm, t1, pm, p1, depth + 1);
      return;
    }
    out.push({ cubic, straight: false });
  };
  walk(0, 1, map(c[0]), map(c[3]), 0);
  return out;
}

function cubicBounds(list: Cubic[]): Rect {
  const pts: V[] = [];
  for (const c of list) {
    pts.push(c[0], c[3]);
    for (const k of ['x', 'y'] as const) {
      const [p0, p1, p2, p3] = c.map((p) => p[k]);
      const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), d = p1 - p0;
      const roots = Math.abs(a) < 1e-9 ? (Math.abs(b) < 1e-9 ? [] : [-d / b]) : (() => {
        const q = b * b - 4 * a * d;
        return q < 0 ? [] : [(-b + Math.sqrt(q)) / (2 * a), (-b - Math.sqrt(q)) / (2 * a)];
      })();
      for (const t of roots) if (t > 0 && t < 1) pts.push(cubicAt(c, t));
    }
  }
  return bounds(pts);
}

/**
 * Warp a vector network. `toPage` places it on the page and `map` is page to page.
 * The result is relative to its own top-left corner, with `box` saying where that is.
 */
export function warpNetwork(net: Network, toPage: Mat, map: Map2, tol: number): { net: Network; box: Rect } {
  const pos = net.vertices.map((p) => apply(toPage, p));
  const vertices: { x: number; y: number; strokeCap?: any; strokeJoin?: any }[] = net.vertices.map((p, i) => {
    const q = map(pos[i]);
    return { x: q.x, y: q.y, strokeCap: p.strokeCap, strokeJoin: p.strokeJoin };
  });
  const turn = (t: V | undefined): V => {
    const a = t ?? ZERO;
    return { x: toPage[0][0] * a.x + toPage[0][1] * a.y, y: toPage[1][0] * a.x + toPage[1][1] * a.y };
  };

  const segments: { start: number; end: number; tangentStart: V; tangentEnd: V }[] = [];
  const pieces: number[][] = [];
  const cubics: Cubic[] = [];
  for (const s of net.segments) {
    const a = pos[s.start], d = pos[s.end], ta = turn(s.tangentStart), td = turn(s.tangentEnd);
    const straight = len(ta) < 1e-6 && len(td) < 1e-6;
    const c: Cubic = straight
      ? [a, add(a, scale(sub(d, a), 1 / 3)), add(a, scale(sub(d, a), 2 / 3)), d]
      : [a, add(a, ta), add(d, td), d];
    const parts = warpCubic(c, straight, map, tol);
    let from = s.start;
    pieces.push(parts.map(({ cubic, straight: flat }, i) => {
      let to = s.end;
      if (i < parts.length - 1) to = vertices.push({ x: cubic[3].x, y: cubic[3].y }) - 1;
      cubics.push(cubic);
      segments.push({
        start: from, end: to,
        tangentStart: flat ? ZERO : sub(cubic[1], cubic[0]),
        tangentEnd: flat ? ZERO : sub(cubic[2], cubic[3]),
      });
      from = to;
      return segments.length - 1;
    }));
  }

  // A loop lists segments in walking order but a segment may be walked backwards.
  const regions = (net.regions ?? []).map((r) => ({
    ...r,
    loops: r.loops.map((loop) => {
      const out: number[] = [];
      let at = -1;
      loop.forEach((id, i) => {
        const s = net.segments[id];
        let forward: boolean;
        if (i === 0) {
          const n = net.segments[loop[1 % loop.length]];
          forward = loop.length === 1 || s.end === n.start || s.end === n.end;
        } else forward = s.start === at;
        at = forward ? s.end : s.start;
        out.push(...(forward ? pieces[id] : [...pieces[id]].reverse()));
      });
      return out;
    }),
  }));

  const box = cubics.length ? cubicBounds(cubics) : bounds(vertices);
  return {
    net: { vertices: vertices.map((p) => ({ ...p, x: p.x - box.x, y: p.y - box.y })), segments, regions },
    box,
  };
}
