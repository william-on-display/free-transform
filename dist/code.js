"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defProps = Object.defineProperties;
  var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
  var __getOwnPropSymbols = Object.getOwnPropertySymbols;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __propIsEnum = Object.prototype.propertyIsEnumerable;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __spreadValues = (a, b) => {
    for (var prop in b || (b = {}))
      if (__hasOwnProp.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    if (__getOwnPropSymbols)
      for (var prop of __getOwnPropSymbols(b)) {
        if (__propIsEnum.call(b, prop))
          __defNormalProp(a, prop, b[prop]);
      }
    return a;
  };
  var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));

  // src/core/geom.ts
  var v = (x, y) => ({ x, y });
  var add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  var sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  var scale = (a, s) => ({ x: a.x * s, y: a.y * s });
  var cross = (a, b) => a.x * b.y - a.y * b.x;
  var len = (a) => Math.hypot(a.x, a.y);
  var clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  var apply = (m, p) => ({
    x: m[0][0] * p.x + m[0][1] * p.y + m[0][2],
    y: m[1][0] * p.x + m[1][1] * p.y + m[1][2]
  });
  function mul(a, b) {
    const r = (i) => [
      a[i][0] * b[0][0] + a[i][1] * b[1][0],
      a[i][0] * b[0][1] + a[i][1] * b[1][1],
      a[i][0] * b[0][2] + a[i][1] * b[1][2] + a[i][2]
    ];
    return [r(0), r(1)];
  }
  var det = (m) => m[0][0] * m[1][1] - m[0][1] * m[1][0];
  function inv(m) {
    const d = det(m) || 1e-12;
    const a = m[1][1] / d, c = -m[0][1] / d, b = -m[1][0] / d, e = m[0][0] / d;
    return [
      [a, c, -(a * m[0][2] + c * m[1][2])],
      [b, e, -(b * m[0][2] + e * m[1][2])]
    ];
  }
  var translate = (x, y) => [[1, 0, x], [0, 1, y]];
  var scaling = (x, y) => [[x, 0, 0], [0, y, 0]];
  var rotation = (r) => [[Math.cos(r), -Math.sin(r), 0], [Math.sin(r), Math.cos(r), 0]];
  var about = (m, c) => mul(translate(c.x, c.y), mul(m, translate(-c.x, -c.y)));
  var basis = (o, ex, ey) => [[ex.x, ey.x, o.x], [ex.y, ey.y, o.y]];
  function bounds(pts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  var quadOf = (m) => [apply(m, v(0, 0)), apply(m, v(1, 0)), apply(m, v(1, 1)), apply(m, v(0, 1))];
  var mapQuad = (q, f) => [f(q[0]), f(q[1]), f(q[2]), f(q[3])];
  function quadAffine(q) {
    const ex = scale(add(sub(q[1], q[0]), sub(q[2], q[3])), 0.5);
    const ey = scale(add(sub(q[3], q[0]), sub(q[2], q[1])), 0.5);
    const c = scale(add(add(q[0], q[1]), add(q[2], q[3])), 0.25);
    return basis(sub(c, scale(add(ex, ey), 0.5)), ex, ey);
  }
  function isParallelogram(q, tol = 0.01) {
    return len(sub(add(q[0], q[2]), add(q[1], q[3]))) < tol;
  }
  function homography(q) {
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
    const floor = 0.1 * Math.min(1, 1 + g, 1 + h, 1 + g + h);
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
      }
    };
  }
  function fitAffine(f, r) {
    const N = 5, w = r.w || 1, h = r.h || 1;
    let sx = 0, sy = 0, xu = 0, xv = 0, yu = 0, yv = 0, uu = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const a = i / (N - 1) - 0.5, b = j / (N - 1) - 0.5;
      const q = f(v(r.x + r.w / 2 + a * w, r.y + r.h / 2 + b * h));
      sx += q.x;
      sy += q.y;
      xu += q.x * a;
      xv += q.x * b;
      yu += q.y * a;
      yv += q.y * b;
      uu += a * a;
    }
    const n = N * N;
    const unit = [[xu / uu, xv / uu, sx / n], [yu / uu, yv / uu, sy / n]];
    return mul(unit, mul(scaling(1 / w, 1 / h), translate(-(r.x + r.w / 2), -(r.y + r.h / 2))));
  }
  function svd(m) {
    const a = m[0][0], b = m[0][1], c = m[1][0], d = m[1][1];
    const E = (a + d) / 2, F = (a - d) / 2, G = (c + b) / 2, H = (c - b) / 2;
    const Q = Math.hypot(E, H), R = Math.hypot(F, G);
    const a1 = Math.atan2(G, F), a2 = Math.atan2(H, E);
    return { phi: (a2 + a1) / 2, s1: Q + R, s2: Q - R, psi: (a2 - a1) / 2 };
  }

  // src/core/warp.ts
  var NO_WARP = { style: "none", bend: 0.5, h: 0, v: 0, vertical: false, mesh: null };
  var { PI, sin, cos, hypot } = Math;
  var FN = {
    arc(x, y, b, hw) {
      if (Math.abs(b) < 1e-5) return [x, y];
      const s = Math.sign(b), theta = Math.abs(b) * PI;
      const mid = Math.max(1 / theta, hw * 0.55);
      const r = mid - s * y * hw * 0.5, a = x * theta / 2;
      const sagitta = mid * (1 - cos(Math.min(theta / 2, PI / 2)));
      return [2 * r * sin(a), s * 2 * (mid - r * cos(a) - sagitta / 2) / hw];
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
    rise: (x, y, b) => [x, y - b * sin(PI / 2 * x)],
    fisheye(x, y, b) {
      const r = hypot(x, y);
      if (r >= 1 || r < 1e-6) return [x, y];
      const to = b > 0 ? r + b * (sin(r * PI / 2) - r) : r - 0.6 * -b * (r - r * r);
      return [x * to / r, y * to / r];
    },
    inflate: (x, y, b) => [x * (1 + 0.5 * b * (1 - y * y)), y * (1 + 0.5 * b * (1 - x * x))],
    squeeze: (x, y, b) => [x * (1 - 0.5 * b * (1 - y * y)), y * (1 + 0.5 * b * (1 - x * x))],
    twist(x, y, b) {
      const r = hypot(x, y);
      if (r >= 1) return [x, y];
      const a = b * PI * (1 - r) * (1 - r), c = cos(a), s = sin(a);
      return [x * c - y * s, x * s + y * c];
    }
  };
  function makeWarp(w, aspect) {
    if (w.style === "none") return null;
    if (w.style === "custom") return w.mesh && !isRestMesh(w.mesh) ? meshMap(w.mesh) : null;
    if (Math.abs(w.bend) < 1e-5 && Math.abs(w.h) < 1e-5 && Math.abs(w.v) < 1e-5) return null;
    const fn = FN[w.style], hw = w.vertical ? aspect : 1 / aspect;
    return (p) => {
      const x = p.x * 2 - 1, y = p.y * 2 - 1;
      let X, Y;
      if (w.vertical) [Y, X] = fn(y, x, w.bend, hw);
      else [X, Y] = fn(x, y, w.bend, hw);
      Y *= Math.max(0.02, 1 + 0.9 * w.h * x);
      X *= Math.max(0.02, 1 + 0.9 * w.v * y);
      return { x: (X + 1) / 2, y: (Y + 1) / 2 };
    };
  }
  function basisAt(mesh, t) {
    if (t < 0 || t > 1) {
      const e = t < 0 ? 0 : 1, d = t < 0 ? 1e-4 : -1e-4;
      const a = basisAt(mesh, e), b = basisAt(mesh, e + d);
      return a.map((n2, i2) => n2 + (b[i2] - n2) / d * (t - e));
    }
    if (mesh.kind === "bezier") {
      const s = 1 - t;
      return [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    }
    const n = mesh.n, out = new Array(n).fill(0);
    const u = t * (n - 1), i = Math.min(n - 2, Math.floor(u)), f = u - i;
    const w = [
      (-f * f * f + 2 * f * f - f) / 2,
      (3 * f * f * f - 5 * f * f + 2) / 2,
      (-3 * f * f * f + 4 * f * f + f) / 2,
      (f * f * f - f * f) / 2
    ];
    w.forEach((k, j) => {
      const at = i - 1 + j;
      if (at < 0) {
        out[0] += 2 * k;
        out[1] -= k;
      } else if (at >= n) {
        out[n - 1] += 2 * k;
        out[n - 2] -= k;
      } else out[at] += k;
    });
    return out;
  }
  function meshMap(mesh) {
    const n = mesh.n;
    return (p) => {
      const bu = basisAt(mesh, p.x), bv = basisAt(mesh, p.y);
      let x = 0, y = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const k = bu[i] * bv[j], q = mesh.pts[j * n + i];
        x += k * q.x;
        y += k * q.y;
      }
      return { x, y };
    };
  }
  function isRestMesh(m) {
    return m.pts.every((p, k) => Math.hypot(p.x - k % m.n / (m.n - 1), p.y - Math.floor(k / m.n) / (m.n - 1)) < 1e-6);
  }

  // src/core/state.ts
  var DEFAULT_OPTIONS = { output: "auto", source: "hide", outlineStrokes: true, resolution: 2 };
  var initialState = (box) => ({
    quad: quadOf(box),
    rot: Math.atan2(box[1][0], box[0][0]),
    warp: NO_WARP
  });
  var aspectOf = (box) => Math.max(len(v(box[0][0], box[1][0])), 0.01) / Math.max(len(v(box[0][1], box[1][1])), 0.01);
  function resolve(box, s) {
    const toUnit = inv(box), warp = makeWarp(s.warp, aspectOf(box));
    if (!warp && isParallelogram(s.quad)) {
      const m = mul(quadAffine(s.quad), toUnit);
      return { map: (p) => apply(m, p), affine: m };
    }
    const h = homography(s.quad);
    return { map: warp ? (p) => h.to(warp(apply(toUnit, p))) : (p) => h.to(apply(toUnit, p)), affine: null };
  }
  var isUnchanged = (box, s) => !makeWarp(s.warp, aspectOf(box)) && quadOf(box).every((p, i) => len(sub(p, s.quad[i])) < 5e-3);
  function toRecipe(box, s) {
    const { affine } = resolve(box, s), c = apply(box, v(0.5, 0.5)), rot = s.rot - initialState(box).rot;
    if (affine) return { kind: "affine", linear: [[affine[0][0], affine[0][1], 0], [affine[1][0], affine[1][1], 0]], move: sub(apply(affine, c), c), rot };
    const toUnit = inv(box);
    return { kind: "shape", quad: mapQuad(s.quad, (p) => apply(toUnit, p)), rot, warp: s.warp };
  }
  function fromRecipe(box, r) {
    const s = initialState(box);
    if (r.kind === "shape") return { quad: mapQuad(r.quad, (p) => apply(box, p)), rot: s.rot + r.rot, warp: r.warp };
    const m = mul(translate(r.move.x, r.move.y), about(r.linear, apply(box, v(0.5, 0.5))));
    return __spreadProps(__spreadValues({}, s), { rot: s.rot + r.rot, quad: mapQuad(s.quad, (p) => apply(m, p)) });
  }

  // src/core/network.ts
  var ZERO = { x: 0, y: 0 };
  var MAX_DEPTH = 7;
  function cubicAt([a, b, c, d], t) {
    const s = 1 - t, k0 = s * s * s, k1 = 3 * s * s * t, k2 = 3 * s * t * t, k3 = t * t * t;
    return { x: k0 * a.x + k1 * b.x + k2 * c.x + k3 * d.x, y: k0 * a.y + k1 * b.y + k2 * c.y + k3 * d.y };
  }
  function distToLine(p, a, b) {
    const d = sub(b, a), l2 = d.x * d.x + d.y * d.y;
    const t = l2 ? Math.min(1, Math.max(0, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2)) : 0;
    return Math.hypot(p.x - a.x - d.x * t, p.y - a.y - d.y * t);
  }
  function distToCubic(p, c) {
    const N = 16, d = (t) => len(sub(cubicAt(c, t), p));
    let best = 0, bd = Infinity;
    for (let i = 0; i <= N; i++) {
      const k = d(i / N);
      if (k < bd) {
        bd = k;
        best = i / N;
      }
    }
    let lo = Math.max(0, best - 1 / N), hi = Math.min(1, best + 1 / N);
    for (let i = 0; i < 7; i++) {
      const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
      if (d(a) < d(b)) hi = b;
      else lo = a;
    }
    return Math.min(bd, distToLine(p, cubicAt(c, lo), cubicAt(c, hi)));
  }
  function warpCubic(c, straight, map, tol) {
    const at = (t) => map(cubicAt(c, t));
    const out = [];
    const SAMPLES = [0.07, 0.2, 0.35, 0.5, 0.65, 0.8, 0.93];
    const walk = (t0, t1, p0, p1, depth) => {
      const dt = t1 - t0, pts = SAMPLES.map((s) => at(t0 + s * dt));
      if (straight && pts.every((p) => distToLine(p, p0, p1) < tol)) {
        out.push({ cubic: [p0, p0, p1, p1], straight: true });
        return;
      }
      const e = dt * 1e-3;
      const d = (t, s) => {
        const p = at(t), q = at(t + s * e), r = at(t + s * 2 * e);
        return scale({ x: -3 * p.x + 4 * q.x - r.x, y: -3 * p.y + 4 * q.y - r.y }, s / (2 * e));
      };
      const cubic = [p0, add(p0, scale(d(t0, 1), dt / 3)), sub(p1, scale(d(t1, -1), dt / 3)), p1];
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
  function cubicBounds(list) {
    const pts = [];
    for (const c of list) {
      pts.push(c[0], c[3]);
      for (const k of ["x", "y"]) {
        const [p0, p1, p2, p3] = c.map((p) => p[k]);
        const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), d = p1 - p0;
        const roots = Math.abs(a) < 1e-9 ? Math.abs(b) < 1e-9 ? [] : [-d / b] : (() => {
          const q = b * b - 4 * a * d;
          return q < 0 ? [] : [(-b + Math.sqrt(q)) / (2 * a), (-b - Math.sqrt(q)) / (2 * a)];
        })();
        for (const t of roots) if (t > 0 && t < 1) pts.push(cubicAt(c, t));
      }
    }
    return bounds(pts);
  }
  function warpNetwork(net, toPage, map, tol) {
    var _a;
    const pos = net.vertices.map((p) => apply(toPage, p));
    const vertices = net.vertices.map((p, i) => {
      const q = map(pos[i]);
      return { x: q.x, y: q.y, strokeCap: p.strokeCap, strokeJoin: p.strokeJoin };
    });
    const turn = (t) => {
      const a = t != null ? t : ZERO;
      return { x: toPage[0][0] * a.x + toPage[0][1] * a.y, y: toPage[1][0] * a.x + toPage[1][1] * a.y };
    };
    const segments = [];
    const pieces = [];
    const cubics = [];
    for (const s of net.segments) {
      const a = pos[s.start], d = pos[s.end], ta = turn(s.tangentStart), td = turn(s.tangentEnd);
      const straight = len(ta) < 1e-6 && len(td) < 1e-6;
      const c = straight ? [a, add(a, scale(sub(d, a), 1 / 3)), add(a, scale(sub(d, a), 2 / 3)), d] : [a, add(a, ta), add(d, td), d];
      const parts = warpCubic(c, straight, map, tol);
      let from = s.start;
      pieces.push(parts.map(({ cubic, straight: flat }, i) => {
        let to = s.end;
        if (i < parts.length - 1) to = vertices.push({ x: cubic[3].x, y: cubic[3].y }) - 1;
        cubics.push(cubic);
        segments.push({
          start: from,
          end: to,
          tangentStart: flat ? ZERO : sub(cubic[1], cubic[0]),
          tangentEnd: flat ? ZERO : sub(cubic[2], cubic[3])
        });
        from = to;
        return segments.length - 1;
      }));
    }
    const regions = ((_a = net.regions) != null ? _a : []).map((r) => __spreadProps(__spreadValues({}, r), {
      loops: r.loops.map((loop) => {
        const out = [];
        let at = -1;
        loop.forEach((id, i) => {
          const s = net.segments[id];
          let forward;
          if (i === 0) {
            const n = net.segments[loop[1 % loop.length]];
            forward = loop.length === 1 || s.end === n.start || s.end === n.end;
          } else forward = s.start === at;
          at = forward ? s.end : s.start;
          out.push(...forward ? pieces[id] : [...pieces[id]].reverse());
        });
        return out;
      })
    }));
    const box = cubics.length ? cubicBounds(cubics) : bounds(vertices);
    return {
      net: { vertices: vertices.map((p) => __spreadProps(__spreadValues({}, p), { x: p.x - box.x, y: p.y - box.y })), segments, regions },
      box
    };
  }

  // src/main/nodes.ts
  var WRAP_KEY = "stretch-wrapper";
  var toRect = (r) => ({ x: r.x, y: r.y, w: r.width, h: r.height });
  var isPassThrough = (n) => n.type === "GROUP" || n.type === "BOOLEAN_OPERATION" || n.type === "TRANSFORM_GROUP";
  function spaceOf(parent) {
    let p = parent;
    while (p && isPassThrough(p)) p = p.parent;
    return p && "absoluteTransform" in p ? p.absoluteTransform : [[1, 0, 0], [0, 1, 0]];
  }
  function wrapped(node) {
    if (node.type !== "FRAME" || node.getPluginData(WRAP_KEY) !== "1" || node.children.length !== 1) return null;
    return node.children[0];
  }
  var markWrapper = (f) => f.setPluginData(WRAP_KEY, "1");
  function nodeBox(node) {
    var _a;
    const n = (_a = wrapped(node)) != null ? _a : node;
    return mul(n.absoluteTransform, scaling(Math.max(n.width, 0.01), Math.max(n.height, 0.01)));
  }
  function selectionBox(nodes) {
    if (nodes.length === 1) return nodeBox(nodes[0]);
    const r = bounds(nodes.flatMap((n) => quadOf(nodeBox(n))));
    return [[Math.max(r.w, 0.01), 0, r.x], [0, Math.max(r.h, 0.01), r.y]];
  }
  function isInInstance(node) {
    for (let p = node.parent; p; p = p.parent) if (p.type === "INSTANCE") return true;
    return false;
  }
  function isCropped(node) {
    const b = node.absoluteBoundingBox;
    for (let p = node.parent; p && p.type !== "PAGE" && p.type !== "DOCUMENT"; p = p.parent) {
      if (!("clipsContent" in p) || !p.clipsContent) continue;
      const a = p.absoluteBoundingBox;
      if (!a || !b) return true;
      if (b.x < a.x - 0.01 || b.y < a.y - 0.01 || b.x + b.width > a.x + a.width + 0.01 || b.y + b.height > a.y + a.height + 0.01) return true;
    }
    return false;
  }
  function unitAxes(m) {
    const sx = Math.hypot(m[0][0], m[1][0]), sy = Math.hypot(m[0][1], m[1][1]);
    if (Math.abs(sx - 1) < 1e-4 && Math.abs(sy - 1) < 1e-4) return { unit: m, lost: null };
    const unit = mul(m, scaling(1 / sx, 1 / sy));
    return { unit, lost: mul(m, inv(unit)) };
  }
  function detachedCopy(node) {
    const copy = node.clone();
    const { unit, lost } = unitAxes(node.absoluteTransform);
    figma.currentPage.appendChild(copy);
    copy.visible = true;
    copy.relativeTransform = unit;
    return { copy, lost };
  }
  function insertionPoint(node) {
    let child = node, parent = node.parent;
    const blocked = (p) => p.type === "BOOLEAN_OPERATION" || p.type === "TRANSFORM_GROUP" || p.type === "INSTANCE" || p.type === "COMPONENT_SET";
    for (let p = node.parent, c = node; p && p.type !== "DOCUMENT"; c = p, p = p.parent) {
      if (blocked(p)) {
        child = p;
        parent = p.parent;
      }
    }
    return { parent, index: parent.children.indexOf(child) + 1 };
  }
  function inLayerOrder(nodes) {
    const path = (n) => n.parent && n.parent.type !== "DOCUMENT" ? [...path(n.parent), n.parent.children.indexOf(n)] : [];
    const keyed = nodes.map((n) => ({ n, p: path(n) }));
    keyed.sort((a, b) => {
      for (let i = 0; i < Math.min(a.p.length, b.p.length); i++) if (a.p[i] !== b.p[i]) return a.p[i] - b.p[i];
      return a.p.length - b.p.length;
    });
    return keyed.map((k) => k.n);
  }
  var visiblePaints = (p) => Array.isArray(p) ? p.filter((x) => x.visible !== false && (x.opacity === void 0 || x.opacity > 0)) : [];
  var isVectorPaint = (p) => p.type === "SOLID" || p.type.startsWith("GRADIENT");

  // src/main/convert.ts
  var OUTLINED = /* @__PURE__ */ new Set(["RECTANGLE", "ELLIPSE", "POLYGON", "STAR", "LINE", "VECTOR", "BOOLEAN_OPERATION", "TEXT", "TEXT_PATH"]);
  var CONTAINERS = /* @__PURE__ */ new Set(["FRAME", "COMPONENT", "INSTANCE", "COMPONENT_SET", "SLOT"]);
  var MAX_PIXELS = 4e3;
  var make = (job, n) => {
    job.made.add(n);
    return n;
  };
  var drop = (job, n) => {
    job.made.delete(n);
    if (!n.removed) n.remove();
  };
  var after = (job, lost) => lost ? __spreadProps(__spreadValues({}, job), { map: (p) => job.map(apply(lost, p)) }) : job;
  function copyLook(from, to) {
    const a = from, b = to;
    b.name = a.name;
    if ("opacity" in a) b.opacity = a.opacity;
    if ("blendMode" in a) b.blendMode = a.blendMode;
    if ("effects" in a && a.effects.length) b.effects = a.effects;
    if ("isMask" in a && a.isMask) {
      b.isMask = true;
      b.maskType = a.maskType;
    }
  }
  function plain(n) {
    const a = n;
    if ("opacity" in a) a.opacity = 1;
    if ("blendMode" in a) a.blendMode = "NORMAL";
    if ("effects" in a) a.effects = [];
    if ("isMask" in a) a.isMask = false;
  }
  function needsPixels(n) {
    if (CONTAINERS.has(n.type) || OUTLINED.has(n.type)) {
      const g = n;
      let fills = visiblePaints(g.fills);
      if (n.type === "TEXT" && g.fills === figma.mixed) fills = n.getStyledTextSegments(["fills"]).flatMap((s) => visiblePaints(s.fills));
      return [...fills, ...visiblePaints(g.strokes)].some((p) => !isVectorPaint(p));
    }
    return n.type !== "GROUP" && n.type !== "SLICE";
  }
  function countBitmaps(n, root = false) {
    if (!n.visible && !root) return 0;
    const inside = (n.type === "GROUP" || CONTAINERS.has(n.type)) && "children" in n ? n.children.reduce((t, c) => t + countBitmaps(c), 0) : 0;
    return inside + (needsPixels(n) ? 1 : 0);
  }
  async function convert(node, job) {
    if (!node.visible || node.type === "SLICE") return null;
    let out;
    if (node.type === "GROUP") out = await container(node, job);
    else if (CONTAINERS.has(node.type)) out = await frame(node, job);
    else if (OUTLINED.has(node.type) && !needsPixels(node)) {
      const { copy, lost } = detachedCopy(node);
      plain(make(job, copy));
      out = await outline(copy, after(job, lost));
    } else return convertPixels(node, job);
    if (out) copyLook(node, out);
    return out;
  }
  async function convertPixels(node, job) {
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
    r.fills = [{ type: "IMAGE", scaleMode: "FILL", imageHash: figma.createImage(warped.bytes).hash }];
    copyLook(node, r);
    return r;
  }
  async function render(node, scale2, maxPixels = MAX_PIXELS) {
    const b = node.absoluteRenderBounds;
    if (!b || b.width < 0.01 || b.height < 0.01) return null;
    const k = Math.min(scale2, maxPixels / Math.max(b.width, b.height));
    const bytes = await node.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: k } });
    const u32 = (i) => (bytes[i] << 24 | bytes[i + 1] << 16 | bytes[i + 2] << 8 | bytes[i + 3]) >>> 0;
    return { bytes, rect: { x: b.x, y: b.y, w: u32(16) / k, h: u32(20) / k } };
  }
  function group(nodes, name, job) {
    const g = make(job, figma.group(nodes, figma.currentPage));
    g.name = name;
    return g;
  }
  async function container(node, job) {
    const parts = [];
    for (const c of node.children) {
      const r = await convert(c, job);
      if (r) parts.push(r);
    }
    return parts.length ? group(parts, node.name, job) : null;
  }
  async function frame(node, job) {
    const parts = [];
    const push = (n) => {
      if (n) parts.push(n);
    };
    if (visiblePaints(node.fills).length) push(await panel(node, "fills", "Background", job));
    const kids = [];
    const order = "itemReverseZIndex" in node && node.itemReverseZIndex ? [...node.children].reverse() : node.children;
    for (const c of order) {
      const r = await convert(c, job);
      if (r) kids.push(r);
    }
    if (kids.length) {
      if (node.clipsContent && spills(node)) {
        const mask = await panel(node, "mask", "Clip", job);
        if (mask) {
          figma.currentPage.insertChild(figma.currentPage.children.indexOf(kids[0]), mask);
          const g = group([mask, ...kids], "Content", job);
          mask.isMask = true;
          push(g);
        } else parts.push(...kids);
      } else parts.push(...kids);
    }
    if (visiblePaints(node.strokes).length) push(await panel(node, "strokes", "Border", job));
    return parts.length ? group(parts, node.name, job) : null;
  }
  function spills(node) {
    const f = node.absoluteBoundingBox;
    if (!f) return false;
    const radius = [node.topLeftRadius, node.topRightRadius, node.bottomLeftRadius, node.bottomRightRadius].some((r) => r > 0);
    return node.children.some((c) => {
      const r = c.visible && "absoluteBoundingBox" in c ? c.absoluteBoundingBox : null;
      if (!r) return false;
      const pad = radius ? Math.max(node.topLeftRadius, node.topRightRadius, node.bottomLeftRadius, node.bottomRightRadius) * 0.3 : -0.05;
      return r.x < f.x + pad || r.y < f.y + pad || r.x + r.width > f.x + f.width - pad || r.y + r.height > f.y + f.height - pad;
    });
  }
  async function panel(node, part, name, job) {
    const r = make(job, figma.createRectangle());
    figma.currentPage.appendChild(r);
    r.name = name;
    r.resize(Math.max(node.width, 0.01), Math.max(node.height, 0.01));
    for (const k of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius", "cornerSmoothing"]) r[k] = node[k];
    r.fills = part === "fills" ? node.fills : part === "mask" ? [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }] : [];
    if (part === "strokes") {
      r.strokes = node.strokes;
      r.strokeAlign = node.strokeAlign;
      r.dashPattern = node.dashPattern;
      for (const k of ["strokeTopWeight", "strokeRightWeight", "strokeBottomWeight", "strokeLeftWeight"]) r[k] = node[k];
    }
    const { unit, lost } = unitAxes(node.absoluteTransform);
    r.relativeTransform = unit;
    const next = after(job, lost);
    if (!needsPixels(r)) return outline(r, next);
    const out = await convertPixels(r, lost ? __spreadProps(__spreadValues({}, job), { raster: (p) => job.raster(p, lost) }) : job);
    drop(job, r);
    return out;
  }
  async function outline(copy, job) {
    const name = copy.name;
    let shape;
    try {
      shape = make(job, figma.flatten([copy], figma.currentPage));
      job.made.delete(copy);
    } catch (e) {
      drop(job, copy);
      return null;
    }
    const hasStroke = visiblePaints(shape.strokes).length > 0 && shape.strokeWeight !== 0;
    let stroke = null;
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
    shape.name = "Fill";
    stroke.name = "Stroke";
    return group([shape, stroke], name, job);
  }
  async function warpVector(node, job) {
    var _a, _b;
    const old = toRect((_a = node.absoluteBoundingBox) != null ? _a : { x: node.x, y: node.y, width: node.width, height: node.height });
    const { net, box } = warpNetwork(node.vectorNetwork, node.absoluteTransform, job.map, job.tolerance);
    const repaint = paintMover(job.map, old, box);
    const regions = (_b = net.regions) != null ? _b : [];
    const single = node.fills !== figma.mixed;
    const fills = single ? node.fills : null, strokes = node.strokes;
    const fillStyle = single ? node.fillStyleId : "";
    await node.setVectorNetworkAsync({
      vertices: net.vertices,
      segments: net.segments,
      regions: regions.map((r) => {
        var _a2;
        const base = { windingRule: r.windingRule, loops: r.loops };
        if (fills) return base;
        return r.fillStyleId && !hasGradient(r.fills) ? __spreadProps(__spreadValues({}, base), { fillStyleId: r.fillStyleId }) : __spreadProps(__spreadValues({}, base), { fills: ((_a2 = r.fills) != null ? _a2 : []).map(repaint) });
      })
    });
    node.relativeTransform = translate(box.x, box.y);
    if (fills) {
      if (fillStyle && !hasGradient(fills)) await node.setFillStyleIdAsync(fillStyle);
      else node.fills = fills.map(repaint);
    }
    if (hasGradient(strokes)) node.strokes = strokes.map(repaint);
  }
  var hasGradient = (p) => !!p && p.some((x) => x.type.startsWith("GRADIENT"));
  function paintMover(map, from, to) {
    if (from.w < 0.01 || from.h < 0.01 || to.w < 0.01 || to.h < 0.01) return (p) => p;
    const unit = (r) => mul(translate(r.x, r.y), scaling(r.w, r.h));
    const back = mul(inv(unit(from)), mul(inv(fitAffine(map, from)), unit(to)));
    return (p) => "gradientTransform" in p ? __spreadProps(__spreadValues({}, p), { gradientTransform: mul(p.gradientTransform, back) }) : p;
  }

  // src/main/live.ts
  var SHAPES = /* @__PURE__ */ new Set(["RECTANGLE", "ELLIPSE", "POLYGON", "STAR", "VECTOR", "LINE"]);
  function transformLive(node, m) {
    if (isPassThrough(node) && "children" in node) {
      for (const c of [...node.children]) transformLive(c, m);
      return node;
    }
    const space = spaceOf(node.parent);
    const local = mul(inv(space), mul(m, space));
    const inner = wrapped(node);
    if (inner) return place(inner, mul(local, mul(node.relativeTransform, inner.relativeTransform)), node);
    return place(node, mul(local, node.relativeTransform), null);
  }
  function place(node, t, wrapper) {
    const sx = len(v(t[0][0], t[1][0])), sy = len(v(t[0][1], t[1][1]));
    const even = Math.abs(sx / sy - 1) < 1e-4;
    if (even || canResize(node)) {
      if (wrapper) {
        const p = wrapper.parent;
        p.insertChild(p.children.indexOf(wrapper), node);
        wrapper.remove();
      }
      if (Math.abs(sx - 1) > 1e-5 || Math.abs(sy - 1) > 1e-5) {
        if (even) node.rescale(Math.max(sx, 0.01));
        else node.resize(Math.max(node.width * sx, 0.01), node.type === "LINE" ? 0 : Math.max(node.height * sy, 0.01));
      }
      node.relativeTransform = [[t[0][0] / sx, t[0][1] / sy, t[0][2]], [t[1][0] / sx, t[1][1] / sy, t[1][2]]];
      return node;
    }
    const { phi, s1, s2, psi } = svd(t);
    const h = Math.hypot(s1, s2), c = s1 / h, s = s2 / h;
    const outer = mul(rotation(phi), [[c, c, 0], [-s, s, 0]]);
    const turn = rotation(Math.PI / 4 + psi);
    if (!wrapper) {
      const p = node.parent, i = p.children.indexOf(node);
      wrapper = figma.createFrame();
      wrapper.name = node.name;
      wrapper.fills = [];
      wrapper.clipsContent = false;
      markWrapper(wrapper);
      p.insertChild(i, wrapper);
      const absolute = "layoutPositioning" in node && node.layoutPositioning === "ABSOLUTE";
      wrapper.appendChild(node);
      if (absolute) wrapper.layoutPositioning = "ABSOLUTE";
    }
    node.rescale(Math.max(h / Math.SQRT2, 0.01));
    const r = bounds(quadOf(mul(turn, scaling(node.width, node.height))));
    wrapper.resizeWithoutConstraints(Math.max(r.w, 0.01), Math.max(r.h, 0.01));
    node.relativeTransform = mul(translate(-r.x, -r.y), turn);
    const at = apply(mul(outer, node.relativeTransform), v(0, 0));
    wrapper.relativeTransform = [[outer[0][0], outer[0][1], t[0][2] - at.x], [outer[1][0], outer[1][1], t[1][2] - at.y]];
    return wrapper;
  }
  function canResize(node) {
    return SHAPES.has(node.type) && [...visiblePaints(node.fills), ...visiblePaints(node.strokes)].every(isVectorPaint);
  }

  // src/main/main.ts
  var DATA_KEY = "transform";
  var PREVIEW_PIXELS = 1800;
  var TOOLS = ["free", "skew", "distort", "perspective", "warp"];
  var REFUSED = /* @__PURE__ */ new Set(["SECTION", "SLICE", "PAGE"]);
  var target = null;
  var token = 0;
  var busy = false;
  var uiOpen = false;
  var send = (m) => {
    if (uiOpen) figma.ui.postMessage(m);
  };
  var message = (e) => e instanceof Error ? e.message : String(e);
  var originOf = (n) => {
    const b = n.absoluteBoundingBox;
    return b ? v(b.x, b.y) : v(0, 0);
  };
  async function readTarget() {
    const nodes = inLayerOrder(figma.currentPage.selection);
    if (!nodes.length) return "Select a layer to transform";
    if (nodes.some((n) => REFUSED.has(n.type) || !("absoluteTransform" in n))) return "Sections and slices can\u2019t be transformed. Select the layers inside.";
    if (nodes.length === 1) {
      const saved = await readSaved(nodes[0]);
      if (saved) return saved;
    }
    if (nodes.every((n) => !n.visible)) return "The selected layer is hidden";
    return { nodes, box: selectionBox(nodes), result: null, saved: null };
  }
  async function readSaved(node) {
    const raw = node.getPluginData(DATA_KEY);
    if (!raw) return null;
    try {
      const saved = JSON.parse(raw);
      if (saved.version !== 1) return null;
      const nodes = [];
      for (const id of saved.sources) {
        const n = await figma.getNodeByIdAsync(id);
        if (!n || n.removed || !("absoluteTransform" in n)) return null;
        nodes.push(n);
      }
      const d = sub(originOf(node), saved.at);
      const state = __spreadProps(__spreadValues({}, saved.state), { quad: mapQuad(saved.state.quad, (p) => add(p, d)) });
      return { nodes, box: selectionBox(nodes), result: node, saved: __spreadProps(__spreadValues({}, saved), { state }), resultAt: originOf(node) };
    } catch (e) {
      return null;
    }
  }
  async function preview(nodes, box) {
    const b = bounds(quadOf(box)), out = [];
    const scale2 = clamp(PREVIEW_PIXELS / Math.max(b.w, b.h, 1), 0.05, 4);
    for (const n of nodes) {
      const detach = !n.visible || isCropped(n) || !!unitAxes(n.absoluteTransform).lost;
      if (!detach) {
        const p = await render(n, scale2, 4e3);
        if (p) out.push(p);
        continue;
      }
      const { copy } = detachedCopy(n);
      try {
        const p = await render(copy, scale2, 4e3);
        if (p) out.push(p);
      } finally {
        copy.remove();
      }
    }
    return out;
  }
  var shownKey = "";
  var selectionKey = () => figma.currentPage.id + figma.currentPage.selection.map((n) => n.id).sort().join();
  function targetMoved() {
    if (!target) return false;
    const { nodes, box, result, resultAt } = target;
    if (nodes.some((n) => n.removed) || result && result.removed) return true;
    const now = selectionBox(nodes);
    if (now.some((row, i) => row.some((n, j) => Math.abs(n - box[i][j]) > 0.01))) return true;
    return !!result && len(sub(originOf(result), resultAt)) > 0.01;
  }
  async function refresh() {
    var _a;
    if (!uiOpen || busy) return;
    const mine = ++token;
    shownKey = selectionKey();
    send({ type: "loading" });
    try {
      const t = await readTarget();
      if (mine !== token) return;
      if (typeof t === "string") {
        target = null;
        send({ type: "empty", message: t });
        return;
      }
      const pictures = await preview(t.nodes, t.box);
      if (mine !== token) return;
      target = t;
      const space = spaceOf(((_a = t.result) != null ? _a : t.nodes[0]).parent);
      const info = {
        token: mine,
        name: t.nodes.length === 1 ? t.nodes[0].name : `${t.nodes.length} layers`,
        box: t.box,
        origin: v(space[0][2], space[1][2]),
        pictures,
        bitmapCount: t.nodes.reduce((n, x) => n + countBitmaps(x, true), 0),
        editing: t.saved ? { state: t.saved.state, options: __spreadValues(__spreadValues({}, DEFAULT_OPTIONS), t.saved.options) } : null
      };
      send({ type: "selection", info });
    } catch (e) {
      if (mine === token) send({ type: "empty", message: `Couldn\u2019t read this layer: ${message(e)}` });
    }
  }
  var nextJob = 0;
  var waiting = /* @__PURE__ */ new Map();
  var rasterInUi = (box, state, resolution) => async (picture, pre) => {
    await ensureUi(false);
    const job = ++nextJob;
    const done = new Promise((ok, fail) => waiting.set(job, { ok, fail }));
    send({ type: "raster", job, picture, pre, box, state, resolution });
    return done;
  };
  async function applyTransform(t, state, options) {
    const { map, affine } = resolve(t.box, state);
    const editing = !!t.result;
    if (affine && options.output === "auto") {
      const done = t.nodes.map((n) => {
        const locked = isInInstance(n);
        if (!editing && !locked && options.source !== "keep") return transformLive(n, affine);
        const out2 = transformLive(copyBeside(n), affine);
        if (locked && !editing && options.source !== "keep") n.visible = false;
        return out2;
      });
      if (!editing) {
        if (done.length === 1 && isInInstance(t.nodes[0])) remember(done[0], t, state, options);
        return done;
      }
      const spot = placeOf(t);
      const out = done.length > 1 ? [figma.group(done, spot.parent, spot.index)] : done;
      moveTo(out[0], spot);
      t.result.remove();
      remember(out[0], t, state, options);
      return out;
    }
    const area = bounds(quadOf(t.box));
    const near = fitAffine(map, area);
    const job = {
      map,
      options,
      tolerance: clamp(Math.max(area.w, area.h) / 8e3, 0.03, 0.25),
      magnify: clamp(Math.max(len(v(near[0][0], near[1][0])), len(v(near[0][1], near[1][1]))), 1, 4),
      raster: rasterInUi(t.box, state, options.resolution),
      made: /* @__PURE__ */ new Set()
    };
    const parts = [];
    const hidden = t.nodes.filter((n) => !n.visible);
    try {
      for (const n of t.nodes) {
        let from = n;
        if (editing && !n.visible) {
          from = copyBeside(n);
          make(job, from);
        }
        const r = await (options.output === "image" ? convertPixels(from, job) : convert(from, job));
        if (from !== n) drop(job, from);
        if (r) parts.push(r);
      }
      if (!parts.length) throw new Error("There is nothing visible to transform here");
      const spot = placeOf(t);
      const out = parts.length > 1 ? make(job, figma.group(parts, figma.currentPage)) : parts[0];
      if (parts.length > 1) out.name = t.nodes.map((n) => n.name).slice(0, 2).join(" + ");
      moveTo(out, spot);
      if (editing) t.result.remove();
      else if (options.source !== "keep") {
        for (const n of t.nodes) retire(n, options.source === "delete");
      }
      if (editing || options.source !== "delete") remember(out, t, state, options);
      return [out];
    } catch (e) {
      for (const n of job.made) if (!n.removed) n.remove();
      for (const n of hidden) if (!n.removed) n.visible = false;
      throw e;
    }
  }
  function placeOf(t) {
    var _a;
    return insertionPoint((_a = t.result) != null ? _a : t.nodes[t.nodes.length - 1]);
  }
  function moveTo(node, spot) {
    const at = node.absoluteTransform;
    spot.parent.insertChild(Math.min(spot.index, spot.parent.children.length), node);
    node.relativeTransform = mul(inv(spaceOf(node.parent)), at);
  }
  function copyBeside(n) {
    const copy = n.clone(), { parent, index } = insertionPoint(n);
    const at = n.absoluteTransform;
    parent.insertChild(index, copy);
    copy.visible = true;
    copy.relativeTransform = mul(inv(spaceOf(parent)), at);
    return copy;
  }
  function retire(n, remove) {
    const isMain = n.type === "COMPONENT" || n.type === "COMPONENT_SET";
    if (!remove || isMain) {
      n.visible = false;
      return;
    }
    try {
      n.remove();
    } catch (e) {
      n.visible = false;
    }
  }
  function remember(out, t, state, options) {
    const saved = { version: 1, sources: t.nodes.map((n) => n.id), state, options, at: originOf(out) };
    out.setPluginData(DATA_KEY, JSON.stringify(saved));
    out.setRelaunchData({ edit: "" });
  }
  function explain(e) {
    const m = message(e);
    if (/instance/i.test(m)) return "Figma doesn\u2019t allow this inside an instance. Detach the instance and try again.";
    if (/font/i.test(m)) return "This text uses a font that isn\u2019t available. Replace the font and try again.";
    return m.replace(/^in \w+: /, "");
  }
  async function run(t, state, options) {
    busy = true;
    try {
      if (isUnchanged(t.box, state) && options.output === "auto" && !t.result) throw new Error("Nothing to apply yet");
      const out = await applyTransform(t, state, options);
      figma.currentPage.selection = out;
      figma.commitUndo();
      await figma.clientStorage.setAsync("last", { recipe: toRecipe(t.box, state), options });
    } finally {
      busy = false;
    }
  }
  async function transformAgain() {
    const last = await figma.clientStorage.getAsync("last");
    if (!last) throw new Error("Nothing to repeat yet. Apply a transform first.");
    const nodes = inLayerOrder(figma.currentPage.selection);
    if (!nodes.length) throw new Error("Select a layer to transform");
    if (nodes.some((n) => REFUSED.has(n.type))) throw new Error("Sections and slices can\u2019t be transformed");
    const t = { nodes, box: selectionBox(nodes), result: null, saved: null };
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
  var uiReady = null;
  var markReady = () => {
  };
  function ensureUi(visible, size = { w: 900, h: 620 }) {
    if (!uiReady) {
      uiReady = new Promise((r) => {
        markReady = r;
      });
      figma.showUI(__html__, { visible, width: size.w, height: size.h, themeColors: true });
      uiOpen = true;
    }
    return uiReady;
  }
  async function open(tool) {
    const [size, options] = await Promise.all([figma.clientStorage.getAsync("size"), figma.clientStorage.getAsync("options")]);
    await ensureUi(true, size);
    send({ type: "setup", tool, options: __spreadValues(__spreadValues({}, DEFAULT_OPTIONS), options) });
    let timer;
    const soon = (check) => {
      if (busy) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (check()) void refresh();
      }, 120);
    };
    const reselected = () => soon(() => selectionKey() !== shownKey);
    figma.on("selectionchange", reselected);
    const edited = () => soon(() => selectionKey() !== shownKey || targetMoved());
    let page = figma.currentPage;
    page.on("nodechange", edited);
    figma.on("currentpagechange", () => {
      page.off("nodechange", edited);
      page = figma.currentPage;
      page.on("nodechange", edited);
      reselected();
    });
    await refresh();
  }
  async function onMessage(m) {
    var _a;
    switch (m.type) {
      case "ready":
        markReady();
        break;
      case "close":
        figma.closePlugin();
        break;
      case "restore":
        await restore();
        break;
      case "resize": {
        const size = { w: Math.round(clamp(m.w, 680, 1600)), h: Math.round(clamp(m.h, 460, 1200)) };
        figma.ui.resize(size.w, size.h);
        await figma.clientStorage.setAsync("size", size);
        break;
      }
      case "rastered": {
        const w = waiting.get(m.job);
        waiting.delete(m.job);
        if (w) m.picture ? w.ok(m.picture) : w.fail(new Error((_a = m.error) != null ? _a : "Image warp failed"));
        break;
      }
      case "apply": {
        if (busy) break;
        if (!target || m.token !== token) {
          send({ type: "finished", error: "The selection changed. Try again." });
          break;
        }
        try {
          if (target.nodes.some((n) => n.removed) || target.result && target.result.removed) throw new Error("The selected layer no longer exists");
          await figma.clientStorage.setAsync("options", m.options);
          await run(target, m.state, m.options);
          if (m.close) {
            figma.closePlugin("Transform applied");
            return;
          }
          send({ type: "finished" });
          await refresh();
        } catch (e) {
          send({ type: "finished", error: explain(e) });
        }
        break;
      }
    }
  }
  function start() {
    figma.skipInvisibleInstanceChildren = false;
    figma.ui.onmessage = (m) => {
      onMessage(m).catch((e) => figma.notify(explain(e), { error: true }));
    };
    const command = figma.command;
    if (command === "again") {
      transformAgain().then(() => figma.closePlugin("Transform repeated"), (e) => figma.closePlugin(explain(e)));
      return;
    }
    const tool = TOOLS.includes(command) ? command : "free";
    open(tool).catch((e) => figma.closePlugin(explain(e)));
  }
  start();
})();
