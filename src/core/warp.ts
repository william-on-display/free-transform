import { add, clamp, scale, v, type V } from './geom.ts';

/** The 15 warp styles shared by Photoshop and Illustrator, in their menu order. */
export const PRESETS = [
  ['arc', 'Arc'], ['arcLower', 'Arc Lower'], ['arcUpper', 'Arc Upper'], ['arch', 'Arch'], ['bulge', 'Bulge'],
  ['shellLower', 'Shell Lower'], ['shellUpper', 'Shell Upper'], ['flag', 'Flag'], ['wave', 'Wave'], ['fish', 'Fish'],
  ['rise', 'Rise'], ['fisheye', 'Fisheye'], ['inflate', 'Inflate'], ['squeeze', 'Squeeze'], ['twist', 'Twist'],
] as const;
export type Preset = (typeof PRESETS)[number][0];
export type WarpStyle = 'none' | 'custom' | Preset;

/**
 * Control points in box space (0..1), row by row.
 * bezier: a 4x4 Bezier patch, like Photoshop's custom warp. Its handles sit off the surface.
 * grid:   n x n points the surface passes through, like a split warp or an Illustrator mesh.
 */
export interface Mesh { kind: 'bezier' | 'grid'; n: number; pts: V[] }

export interface WarpState {
  style: WarpStyle;
  /** -1..1, shown as -100%..100%. */
  bend: number;
  h: number;
  v: number;
  vertical: boolean;
  mesh: Mesh | null;
}

export const NO_WARP: WarpState = { style: 'none', bend: 0.5, h: 0, v: 0, vertical: false, mesh: null };

export type Map2 = (p: V) => V;

const { PI, sin, cos, hypot } = Math;

/** x, y run -1..1 over the box (y down), b is the bend, hw is height / width. */
const FN: Record<Preset, (x: number, y: number, b: number, hw: number) => [number, number]> = {
  arc(x, y, b, hw) {
    if (Math.abs(b) < 1e-5) return [x, y];
    const s = Math.sign(b), theta = Math.abs(b) * PI;
    // Keep the middle line's length, but never let the inner edge fold through the centre.
    const mid = Math.max(1 / theta, hw * 0.55);
    const r = mid - s * y * hw * 0.5, a = (x * theta) / 2;
    const sagitta = mid * (1 - cos(Math.min(theta / 2, PI / 2)));
    return [2 * r * sin(a), (s * 2 * (mid - r * cos(a) - sagitta / 2)) / hw];
  },
  arcLower: (x, y, b) => [x, y + b * (1 - x * x) * ((1 + y) / 2)],
  arcUpper: (x, y, b) => [x, y - b * (1 - x * x) * ((1 - y) / 2)],
  arch: (x, y, b) => [x, y - b * 2 * (0.5 - x * x)],
  bulge: (x, y, b) => [x, y * (1 + 0.85 * b * (1 - x * x))],
  shellLower(x, y, b) {
    const t = (1 + y) / 2;
    return [x * (1 + 0.5 * b * t * t), y + b * t * (0.9 * (1 - x * x) - 0.25)];
  },
  shellUpper(x, y, b) {
    const t = (1 - y) / 2;
    return [x * (1 + 0.5 * b * t * t), y - b * t * (0.9 * (1 - x * x) - 0.25)];
  },
  flag: (x, y, b) => [x, y + b * sin(PI * x)],
  wave: (x, y, b) => [x, y + 0.45 * b * sin(PI * x) * (1 - y * y)],
  fish: (x, y, b) => [x, y * (1 - 0.8 * b * sin(PI * x))],
  rise: (x, y, b) => [x, y - b * sin((PI / 2) * x)],
  fisheye(x, y, b) {
    const r = hypot(x, y);
    if (r >= 1 || r < 1e-6) return [x, y];
    const to = b > 0 ? r + b * (sin((r * PI) / 2) - r) : r - 0.6 * -b * (r - r * r);
    return [(x * to) / r, (y * to) / r];
  },
  inflate: (x, y, b) => [x * (1 + 0.5 * b * (1 - y * y)), y * (1 + 0.5 * b * (1 - x * x))],
  squeeze: (x, y, b) => [x * (1 - 0.5 * b * (1 - y * y)), y * (1 + 0.5 * b * (1 - x * x))],
  twist(x, y, b) {
    const r = hypot(x, y);
    if (r >= 1) return [x, y];
    const a = b * PI * (1 - r) * (1 - r), c = cos(a), s = sin(a);
    return [x * c - y * s, x * s + y * c];
  },
};

/** Warp in box space (0..1 on both axes). `aspect` is box width / height. Null means no change. */
export function makeWarp(w: WarpState, aspect: number): Map2 | null {
  if (w.style === 'none') return null;
  if (w.style === 'custom') return w.mesh && !isRestMesh(w.mesh) ? meshMap(w.mesh) : null;
  if (Math.abs(w.bend) < 1e-5 && Math.abs(w.h) < 1e-5 && Math.abs(w.v) < 1e-5) return null;
  const fn = FN[w.style], hw = w.vertical ? aspect : 1 / aspect;
  return (p) => {
    const x = p.x * 2 - 1, y = p.y * 2 - 1;
    let X: number, Y: number;
    if (w.vertical) [Y, X] = fn(y, x, w.bend, hw);
    else [X, Y] = fn(x, y, w.bend, hw);
    // Horizontal / vertical distortion: taper towards one side.
    Y *= Math.max(0.02, 1 + 0.9 * w.h * x);
    X *= Math.max(0.02, 1 + 0.9 * w.v * y);
    return { x: (X + 1) / 2, y: (Y + 1) / 2 };
  };
}

// ---- Meshes ----------------------------------------------------------------

/** Basis weights of each control point along one axis. */
function basisAt(mesh: Mesh, t: number): number[] {
  if (t < 0 || t > 1) {
    // Continue in a straight line past the edges so overhanging content behaves.
    const e = t < 0 ? 0 : 1, d = t < 0 ? 1e-4 : -1e-4;
    const a = basisAt(mesh, e), b = basisAt(mesh, e + d);
    return a.map((n, i) => n + ((b[i] - n) / d) * (t - e));
  }
  if (mesh.kind === 'bezier') {
    const s = 1 - t;
    return [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  }
  const n = mesh.n, out = new Array<number>(n).fill(0);
  const u = t * (n - 1), i = Math.min(n - 2, Math.floor(u)), f = u - i;
  const w = [
    (-f * f * f + 2 * f * f - f) / 2,
    (3 * f * f * f - 5 * f * f + 2) / 2,
    (-3 * f * f * f + 4 * f * f + f) / 2,
    (f * f * f - f * f) / 2,
  ];
  w.forEach((k, j) => {
    const at = i - 1 + j;
    // Phantom points past the ends mirror their neighbours: P[-1] = 2 P[0] - P[1].
    if (at < 0) { out[0] += 2 * k; out[1] -= k; }
    else if (at >= n) { out[n - 1] += 2 * k; out[n - 2] -= k; }
    else out[at] += k;
  });
  return out;
}

export function meshMap(mesh: Mesh): Map2 {
  const n = mesh.n;
  return (p) => {
    const bu = basisAt(mesh, p.x), bv = basisAt(mesh, p.y);
    let x = 0, y = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = bu[i] * bv[j], q = mesh.pts[j * n + i];
      x += k * q.x; y += k * q.y;
    }
    return { x, y };
  };
}

/** Build a mesh that follows an existing warp (or the plain box when warp is null). */
export function fitMesh(kind: Mesh['kind'], n: number, warp: Map2 | null): Mesh {
  if (kind === 'bezier') n = 4;
  const f = warp ?? ((p: V) => p);
  const pts: V[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pts.push(f(v(i / (n - 1), j / (n - 1))));
  if (kind === 'grid') return { kind, n, pts };
  // Samples lie on the surface; solve for the Bezier handles that pass through them.
  const solve = (a: V, b: V, c: V, d: V): [V, V] => [
    scale(add(add(scale(a, -5), scale(b, 18)), add(scale(c, -9), scale(d, 2))), 1 / 6),
    scale(add(add(scale(a, 2), scale(b, -9)), add(scale(c, 18), scale(d, -5))), 1 / 6),
  ];
  for (let j = 0; j < 4; j++) [pts[j * 4 + 1], pts[j * 4 + 2]] = solve(pts[j * 4], pts[j * 4 + 1], pts[j * 4 + 2], pts[j * 4 + 3]);
  for (let i = 0; i < 4; i++) [pts[4 + i], pts[8 + i]] = solve(pts[i], pts[4 + i], pts[8 + i], pts[12 + i]);
  return { kind, n, pts };
}

export function isRestMesh(m: Mesh): boolean {
  return m.pts.every((p, k) => Math.hypot(p.x - (k % m.n) / (m.n - 1), p.y - Math.floor(k / m.n) / (m.n - 1)) < 1e-6);
}

/** Grab the surface at box position `at` and pull it by d, moving nearby points most. */
export function pullMesh(mesh: Mesh, at: V, d: V): Mesh {
  const bu = basisAt(mesh, clamp(at.x, 0, 1)), bv = basisAt(mesh, clamp(at.y, 0, 1));
  let total = 0;
  for (const a of bu) for (const b of bv) total += a * a * b * b;
  return { ...mesh, pts: mesh.pts.map((p, k) => add(p, scale(d, (bu[k % mesh.n] * bv[Math.floor(k / mesh.n)]) / total))) };
}

/** Move one control point. Bezier corners carry their handles along. */
export function movePoint(mesh: Mesh, k: number, d: V): Mesh {
  const move = new Set([k]);
  if (mesh.kind === 'bezier') {
    const i = k % 4, j = Math.floor(k / 4);
    if ((i === 0 || i === 3) && (j === 0 || j === 3)) {
      const di = i ? 2 : 1, dj = j ? 2 : 1;
      move.add(j * 4 + di).add(dj * 4 + i).add(dj * 4 + di);
    }
  }
  return { ...mesh, pts: mesh.pts.map((p, n) => (move.has(n) ? add(p, d) : p)) };
}
