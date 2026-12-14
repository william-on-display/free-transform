export interface V { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
/** Same layout as Figma's Transform: [[a, c, e], [b, d, f]]. */
export type Mat = [[number, number, number], [number, number, number]];
/** Corners in order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [V, V, V, V];

export const IDENTITY: Mat = [[1, 0, 0], [0, 1, 0]];

export const v = (x: number, y: number): V => ({ x, y });
export const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: V, s: number): V => ({ x: a.x * s, y: a.y * s });
export const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
export const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
export const len = (a: V) => Math.hypot(a.x, a.y);
export const lerp = (a: V, b: V, t: number): V => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const apply = (m: Mat, p: V): V => ({
  x: m[0][0] * p.x + m[0][1] * p.y + m[0][2],
  y: m[1][0] * p.x + m[1][1] * p.y + m[1][2],
});

/** mul(a, b) applies b first, then a. */
export function mul(a: Mat, b: Mat): Mat {
  const r = (i: 0 | 1): [number, number, number] => [
    a[i][0] * b[0][0] + a[i][1] * b[1][0],
    a[i][0] * b[0][1] + a[i][1] * b[1][1],
    a[i][0] * b[0][2] + a[i][1] * b[1][2] + a[i][2],
  ];
  return [r(0), r(1)];
}

export const det = (m: Mat) => m[0][0] * m[1][1] - m[0][1] * m[1][0];

export function inv(m: Mat): Mat {
  const d = det(m) || 1e-12;
  const a = m[1][1] / d, c = -m[0][1] / d, b = -m[1][0] / d, e = m[0][0] / d;
  return [
    [a, c, -(a * m[0][2] + c * m[1][2])],
    [b, e, -(b * m[0][2] + e * m[1][2])],
  ];
}

export const translate = (x: number, y: number): Mat => [[1, 0, x], [0, 1, y]];
export const scaling = (x: number, y: number): Mat => [[x, 0, 0], [0, y, 0]];
export const rotation = (r: number): Mat => [[Math.cos(r), -Math.sin(r), 0], [Math.sin(r), Math.cos(r), 0]];
/** Run m with `c` as the origin. */
export const about = (m: Mat, c: V): Mat => mul(translate(c.x, c.y), mul(m, translate(-c.x, -c.y)));

/** Matrix taking the unit square to the parallelogram with origin o and edges ex, ey. */
export const basis = (o: V, ex: V, ey: V): Mat => [[ex.x, ey.x, o.x], [ex.y, ey.y, o.y]];

export function bounds(pts: Iterable<V>): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const corners = (r: Rect): Quad => [v(r.x, r.y), v(r.x + r.w, r.y), v(r.x + r.w, r.y + r.h), v(r.x, r.y + r.h)];
export const quadOf = (m: Mat): Quad => [apply(m, v(0, 0)), apply(m, v(1, 0)), apply(m, v(1, 1)), apply(m, v(0, 1))];
export const mapQuad = (q: Quad, f: (p: V) => V): Quad => [f(q[0]), f(q[1]), f(q[2]), f(q[3])];

/** Best affine fit of a quad: unit square -> average parallelogram. */
export function quadAffine(q: Quad): Mat {
  const ex = scale(add(sub(q[1], q[0]), sub(q[2], q[3])), 0.5);
  const ey = scale(add(sub(q[3], q[0]), sub(q[2], q[1])), 0.5);
  const c = scale(add(add(q[0], q[1]), add(q[2], q[3])), 0.25);
  return basis(sub(c, scale(add(ex, ey), 0.5)), ex, ey);
}

export function isParallelogram(q: Quad, tol = 0.01): boolean {
  return len(sub(add(q[0], q[2]), add(q[1], q[3]))) < tol;
}

/** Strictly convex with some area: the only quads a perspective map can reach. */
export function isConvex(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = sub(q[(i + 1) % 4], q[i]), b = sub(q[(i + 2) % 4], q[(i + 1) % 4]);
    const c = cross(a, b);
    if (Math.abs(c) < 1e-3 * len(a) * len(b) + 1e-9) return false;
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c);
  }
  return true;
}

export interface Homography { to: (p: V) => V; from: (p: V) => V }

/** Perspective map from the unit square to a convex quad, and its inverse. */
export function homography(q: Quad): Homography {
  if (isParallelogram(q, 1e-7)) {
    const m = quadAffine(q), n = inv(m);
    return { to: (p) => apply(m, p), from: (p) => apply(n, p) };
  }
  const [p0, p1, p2, p3] = q;
  const d1 = sub(p1, p2), d2 = sub(p3, p2), s = add(sub(p0, p1), sub(p2, p3));
  const dn = cross(d1, d2) || 1e-12;
  const g = cross(s, d2) / dn, h = cross(d1, s) / dn;
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + h * p3.x, c = p0.x;
  const d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + h * p3.y, f = p0.y;
  // Content can poke outside the box; stop it short of the vanishing line.
  const floor = 0.1 * Math.min(1, 1 + g, 1 + h, 1 + g + h);
  // Adjugate for the inverse.
  const A = e - f * h, B = c * h - b, C = b * f - c * e;
  const D = f * g - d, E = a - c * g, F = c * d - a * f;
  const G = d * h - e * g, H = b * g - a * h, I = a * e - b * d;
  return {
    to: (p) => {
      const w = Math.max(floor, g * p.x + h * p.y + 1);
      return { x: (a * p.x + b * p.y + c) / w, y: (d * p.x + e * p.y + f) / w };
    },
    from: (p) => {
      const w = G * p.x + H * p.y + I || 1e-12;
      return { x: (A * p.x + B * p.y + C) / w, y: (D * p.x + E * p.y + F) / w };
    },
  };
}

/** Least-squares affine approximation of f over a rectangle. */
export function fitAffine(f: (p: V) => V, r: Rect): Mat {
  const N = 5, w = r.w || 1, h = r.h || 1;
  let sx = 0, sy = 0, xu = 0, xv = 0, yu = 0, yv = 0, uu = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const a = i / (N - 1) - 0.5, b = j / (N - 1) - 0.5;
    const q = f(v(r.x + r.w / 2 + a * w, r.y + r.h / 2 + b * h));
    sx += q.x; sy += q.y; xu += q.x * a; xv += q.x * b; yu += q.y * a; yv += q.y * b; uu += a * a;
  }
  const n = N * N;
  const unit: Mat = [[xu / uu, xv / uu, sx / n], [yu / uu, yv / uu, sy / n]];
  return mul(unit, mul(scaling(1 / w, 1 / h), translate(-(r.x + r.w / 2), -(r.y + r.h / 2))));
}

/** L = rot(phi) * diag(s1, s2) * rot(psi); s2 is negative for mirrored matrices. */
export function svd(m: Mat): { phi: number; s1: number; s2: number; psi: number } {
  const a = m[0][0], b = m[0][1], c = m[1][0], d = m[1][1];
  const E = (a + d) / 2, F = (a - d) / 2, G = (c + b) / 2, H = (c - b) / 2;
  const Q = Math.hypot(E, H), R = Math.hypot(F, G);
  const a1 = Math.atan2(G, F), a2 = Math.atan2(H, E);
  return { phi: (a2 + a1) / 2, s1: Q + R, s2: Q - R, psi: (a2 - a1) / 2 };
}
