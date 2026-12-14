import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, basis, homography, inv, isConvex, isParallelogram, len, mul, quadAffine, quadOf, rotation, scaling, sub, svd, v, type Mat, type Quad, type V } from '../src/core/geom.ts';
import { fitMesh, isRestMesh, makeWarp, meshMap, movePoint, NO_WARP, PRESETS, pullMesh } from '../src/core/warp.ts';
import { fromRecipe, initialState, isUnchanged, readFields, resolve, toRecipe, writeFields } from '../src/core/state.ts';
import { cubicAt, distToCubic, warpCubic, warpNetwork, type Cubic, type Network } from '../src/core/network.ts';

const near = (a: V, b: V, tol = 1e-6, msg = '') => assert.ok(len(sub(a, b)) < tol, `${msg} ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const box: Mat = basis(v(100, 200), v(300, 0), v(0, 120));
const samples = [v(0, 0), v(1, 0), v(0.3, 0.7), v(0.5, 0.5), v(1, 1), v(0.9, 0.2)];
const rad = (d: number) => (d * Math.PI) / 180;

test('homography hits its corners and inverts', () => {
  const q: Quad = [v(10, 0), v(90, 20), v(120, 100), v(-20, 80)];
  assert.ok(isConvex(q));
  const h = homography(q);
  [v(0, 0), v(1, 0), v(1, 1), v(0, 1)].forEach((p, i) => near(h.to(p), q[i]));
  for (const p of samples) near(h.from(h.to(p)), p);
  assert.ok(!isConvex([v(0, 0), v(100, 0), v(20, 20), v(0, 100)]));
});

test('svd rebuilds any matrix, mirrored ones included', () => {
  for (const m of [[[2, 1, 0], [0.3, 1.5, 0]], [[-2, 1, 0], [0.3, 1.5, 0]], [[1, 0, 0], [0, 3, 0]]] as Mat[]) {
    const { phi, s1, s2, psi } = svd(m);
    const r = mul(rotation(phi), mul(scaling(s1, s2), rotation(psi)));
    for (const p of samples) near(apply(r, p), apply(m, p));
  }
});

test('numeric fields round-trip and pin the reference point', () => {
  let s = initialState(box);
  s = writeFields(s, { rot: rad(25) }, v(0.5, 0.5));
  s = writeFields(s, { skewH: rad(20), w: -200 }, v(0, 1));
  s = writeFields(s, { skewV: rad(-10) }, v(1, 1));
  const pin = homography(s.quad).to(v(0.5, 0));
  s = writeFields(s, { h: 77 }, v(0.5, 0));
  near(homography(s.quad).to(v(0.5, 0)), pin);
  const f = readFields(s);
  assert.ok(Math.abs(f.w + 200) < 1e-6 && Math.abs(f.h - 77) < 1e-6);
  assert.ok(Math.abs(f.rot - rad(25)) < 1e-9 && Math.abs(f.skewH - rad(20)) < 1e-9 && Math.abs(f.skewV - rad(-10)) < 1e-9);
});

test('horizontal skew is a true shear: height is kept', () => {
  const s = writeFields(initialState(box), { skewH: rad(30) }, v(0.5, 0.5));
  const { affine } = resolve(box, s);
  assert.ok(affine);
  assert.ok(Math.abs(affine[0][1] - Math.tan(rad(30))) < 1e-9 && Math.abs(affine[1][1] - 1) < 1e-9 && Math.abs(affine[1][0]) < 1e-9);
});

test('every preset is the identity at 0% and finite everywhere', () => {
  for (const [style] of PRESETS) for (const vertical of [false, true]) {
    assert.equal(makeWarp({ ...NO_WARP, style, bend: 0, vertical }, 2.5), null);
    const tiny = makeWarp({ ...NO_WARP, style, bend: 1e-4, vertical }, 2.5)!;
    for (const p of samples) near(tiny(p), p, 1e-3, style);
    for (const bend of [-1, -0.5, 0.5, 1]) for (const aspect of [0.2, 1, 8]) {
      const w = makeWarp({ ...NO_WARP, style, bend, vertical, h: 1, v: -1 }, aspect)!;
      for (let x = -0.2; x <= 1.2; x += 0.1) for (let y = -0.2; y <= 1.2; y += 0.1) {
        const q = w(v(x, y));
        assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y), style);
      }
    }
  }
});

test('presets other than twist never turn the surface inside out', () => {
  for (const [style] of PRESETS) for (const bend of [-1, -0.5, 0.5, 1]) for (const aspect of [0.4, 1, 6]) {
    const w = makeWarp({ ...NO_WARP, style, bend }, aspect)!, e = 1e-4;
    for (let x = 0.02; x < 1; x += 0.06) for (let y = 0.02; y < 1; y += 0.06) {
      const o = w(v(x, y)), a = sub(w(v(x + e, y)), o), b = sub(w(v(x, y + e)), o);
      assert.ok(a.x * b.y - a.y * b.x > -1e-12, `${style} ${bend} ${aspect} folds at ${x.toFixed(2)},${y.toFixed(2)}`);
    }
  }
});

test('meshes rest as the identity, follow presets and pull under the cursor', () => {
  for (const [kind, n] of [['bezier', 4], ['grid', 3], ['grid', 5]] as const) {
    const rest = fitMesh(kind, n, null);
    assert.ok(isRestMesh(rest));
    for (const p of [...samples, v(-0.2, 1.3)]) near(meshMap(rest)(p), p, 1e-6, kind);
    const at = v(0.4, 0.6);
    near(meshMap(pullMesh(rest, at, v(0.1, -0.2)))(at), v(0.5, 0.4));
    near(meshMap(movePoint(rest, 0, v(-0.1, -0.1)))(v(0, 0)), v(-0.1, -0.1));
  }
  const arc = makeWarp({ ...NO_WARP, style: 'arc', bend: 0.5 }, 3)!;
  const fit = meshMap(fitMesh('bezier', 4, arc));
  for (const p of samples) near(fit(p), arc(p), 0.03);
});

test('affine maps keep one segment per segment; warps stay on the true curve', () => {
  const c: Cubic = [v(100, 200), v(150, 100), v(300, 330), v(400, 320)];
  const line: Cubic = [v(100, 260), v(200, 260), v(300, 260), v(400, 260)];
  const skew = resolve(box, writeFields(initialState(box), { skewH: 0.5, h: 50 }, v(0, 0)));
  assert.equal(warpCubic(c, false, skew.map, 0.05).length, 1);
  assert.deepEqual(warpCubic(line, true, skew.map, 0.05).map((p) => p.straight), [true]);
  for (const [style] of PRESETS) {
    const { map } = resolve(box, { ...initialState(box), warp: { ...NO_WARP, style, bend: 0.7, h: 0.2 } });
    for (const [src, flat] of [[c, false], [line, true]] as const) {
      const parts = warpCubic(src, flat, map, 0.05);
      assert.ok(parts.length <= 24, `${style} made ${parts.length} pieces`);
      for (let t = 0; t <= 1; t += 0.01) {
        const q = map(cubicAt(src, t));
        const d = Math.min(...parts.map((p) => distToCubic(q, p.cubic)));
        assert.ok(d < 0.15, `${style} is ${d.toFixed(2)} off at ${t.toFixed(2)}`);
      }
    }
  }
});

test('straight edges stay straight under perspective', () => {
  const s = { ...initialState(box), quad: [v(150, 200), v(350, 200), v(400, 320), v(100, 320)] as Quad };
  const r = resolve(box, s);
  assert.equal(r.affine, null);
  assert.deepEqual(warpCubic([v(100, 260), v(200, 260), v(300, 260), v(400, 260)], true, r.map, 0.05).map((p) => p.straight), [true]);
});

test('network regions still walk closed loops after splitting, even backwards ones', () => {
  const net: Network = {
    vertices: [v(0, 0), v(300, 0), v(300, 120), v(0, 120)],
    // Second and fourth segments point against the loop direction.
    segments: [{ start: 0, end: 1 }, { start: 2, end: 1 }, { start: 2, end: 3 }, { start: 0, end: 3 }],
    regions: [{ windingRule: 'NONZERO', loops: [[0, 1, 2, 3]] }],
  };
  const { map } = resolve(box, { ...initialState(box), warp: { ...NO_WARP, style: 'flag', vertical: true, bend: 0.6 } });
  const out = warpNetwork(net, [[1, 0, 100], [0, 1, 200]], map, 0.05);
  assert.ok(out.net.segments.length > 4);
  const loop = out.net.regions![0].loops[0].map((i) => out.net.segments[i]);
  assert.equal(new Set(loop).size, out.net.segments.length);
  loop.forEach((s, i) => {
    const n = loop[(i + 1) % loop.length];
    assert.ok([s.start, s.end].some((e) => e === n.start || e === n.end), `gap after ${i}`);
  });
  const xs = out.net.vertices.map((p) => p.x);
  assert.ok(Math.min(...xs) > -1e-6 && out.box.w > 300);
});

test('a transform can be repeated on another layer', () => {
  const other = basis(v(-50, 10), v(80, 0), v(0, 200));
  const s = writeFields(initialState(box), { rot: rad(30) }, v(0.5, 0.5));
  const again = fromRecipe(other, toRecipe(box, s));
  const f = readFields(again);
  // Rotating a differently shaped layer must not shear it.
  assert.ok(Math.abs(f.rot - rad(30)) < 1e-9 && Math.abs(f.skewH) < 1e-9 && Math.abs(f.w - 80) < 1e-6 && Math.abs(f.h - 200) < 1e-6);
  assert.ok(isParallelogram(again.quad) && isUnchanged(box, initialState(box)) && !isUnchanged(box, s));
  near(apply(inv(box), quadOf(box)[2]), v(1, 1));
  near(apply(quadAffine(s.quad), v(0.5, 0.5)), v(250, 260));
});
