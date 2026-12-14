import {
  about, add, apply, det, homography, inv, isParallelogram, len, mapQuad, mul, quadAffine, quadOf,
  rotation, scaling, sub, translate, v, type Mat, type Quad, type V,
} from './geom.ts';
import { makeWarp, NO_WARP, type Map2, type WarpState } from './warp.ts';

/**
 * One transform: content is first warped inside its box, then the box is
 * mapped onto `quad`. Skew, rotate, distort and perspective only edit the quad.
 */
export interface TransformState {
  /** Page coordinates. */
  quad: Quad;
  /** Which way is "horizontal", in radians. Lets skew and rotation be told apart. */
  rot: number;
  warp: WarpState;
}

export interface Options {
  output: 'auto' | 'vector' | 'image';
  source: 'hide' | 'keep' | 'delete';
  outlineStrokes: boolean;
  /** Pixels per unit for layers that have to become images. */
  resolution: number;
}

export const DEFAULT_OPTIONS: Options = { output: 'auto', source: 'hide', outlineStrokes: true, resolution: 2 };

export interface Resolved {
  /** Page space to page space. */
  map: Map2;
  /** Set when the whole transform is a plain matrix, so layers can stay live. */
  affine: Mat | null;
}

/** `box` takes the unit square to the original bounds on the page. */
export const initialState = (box: Mat): TransformState => ({
  quad: quadOf(box), rot: Math.atan2(box[1][0], box[0][0]), warp: NO_WARP,
});

export const aspectOf = (box: Mat) =>
  Math.max(len(v(box[0][0], box[1][0])), 0.01) / Math.max(len(v(box[0][1], box[1][1])), 0.01);

export function resolve(box: Mat, s: TransformState): Resolved {
  const toUnit = inv(box), warp = makeWarp(s.warp, aspectOf(box));
  if (!warp && isParallelogram(s.quad)) {
    const m = mul(quadAffine(s.quad), toUnit);
    return { map: (p) => apply(m, p), affine: m };
  }
  const h = homography(s.quad);
  return { map: warp ? (p) => h.to(warp(apply(toUnit, p))) : (p) => h.to(apply(toUnit, p)), affine: null };
}

export const isUnchanged = (box: Mat, s: TransformState) =>
  !makeWarp(s.warp, aspectOf(box)) && quadOf(box).every((p, i) => len(sub(p, s.quad[i])) < 0.005);

// ---- Numeric fields ----------------------------------------------------------

export interface Fields { w: number; h: number; rot: number; skewH: number; skewV: number }

/** linear(quad) = R(rot) * [[1, tan skewH], [tan skewV, 1]] * diag(w, h) */
export function readFields(s: TransformState): Fields {
  const m = mul(rotation(-s.rot), quadAffine(s.quad));
  const w = m[0][0], h = m[1][1];
  return { w, h, rot: s.rot, skewH: Math.atan2(m[0][1] * Math.sign(h || 1), Math.abs(h)), skewV: Math.atan2(m[1][0] * Math.sign(w || 1), Math.abs(w)) };
}

/** Change some fields, keeping the reference point (box space) where it is. */
export function writeFields(s: TransformState, change: Partial<Fields>, ref: V): TransformState {
  const f = { ...readFields(s), ...change };
  const a = quadAffine(s.quad), pin = homography(s.quad).to(ref);
  const next = mul(rotation(f.rot), mul([[1, Math.tan(f.skewH), 0], [Math.tan(f.skewV), 1, 0]], scaling(f.w, f.h)));
  if (Math.abs(det(next)) < 1e-9 || Math.abs(det(a)) < 1e-9) return s;
  const delta = mul(next, inv([[a[0][0], a[0][1], 0], [a[1][0], a[1][1], 0]]));
  return { ...s, rot: f.rot, quad: mapQuad(s.quad, (p) => apply(about(delta, pin), p)) };
}

export const moveBy = (s: TransformState, d: V): TransformState => ({ ...s, quad: mapQuad(s.quad, (p) => add(p, d)) });

// ---- Transform Again -----------------------------------------------------------

export type Recipe =
  | { kind: 'affine'; linear: Mat; move: V; rot: number }
  | { kind: 'shape'; quad: Quad; rot: number; warp: WarpState };

/** Describe a transform without reference to the layer it was made on. */
export function toRecipe(box: Mat, s: TransformState): Recipe {
  const { affine } = resolve(box, s), c = apply(box, v(0.5, 0.5)), rot = s.rot - initialState(box).rot;
  if (affine) return { kind: 'affine', linear: [[affine[0][0], affine[0][1], 0], [affine[1][0], affine[1][1], 0]], move: sub(apply(affine, c), c), rot };
  const toUnit = inv(box);
  return { kind: 'shape', quad: mapQuad(s.quad, (p) => apply(toUnit, p)), rot, warp: s.warp };
}

export function fromRecipe(box: Mat, r: Recipe): TransformState {
  const s = initialState(box);
  if (r.kind === 'shape') return { quad: mapQuad(r.quad, (p) => apply(box, p)), rot: s.rot + r.rot, warp: r.warp };
  const m = mul(translate(r.move.x, r.move.y), about(r.linear, apply(box, v(0.5, 0.5))));
  return { ...s, rot: s.rot + r.rot, quad: mapQuad(s.quad, (p) => apply(m, p)) };
}

