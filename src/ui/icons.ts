import { bounds, v, type V } from '../core/geom.ts';
import { makeWarp, NO_WARP, type Preset } from '../core/warp.ts';

const svg = (body: string, size = 20) => `<svg viewBox="0 0 ${size} ${size}" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
const dot = (x: number, y: number) => `<rect x="${x - 1.5}" y="${y - 1.5}" width="3" height="3" fill="currentColor" stroke="none"/>`;

export const ICONS = {
  free: svg(`<rect x="4.500" y="4.500" width="11" height="11"/>${dot(4.5, 4.5)}${dot(15.5, 4.5)}${dot(4.5, 15.5)}${dot(15.5, 15.5)}`),
  skew: svg('<path d="M7 5h10l-4 10H3z"/>'),
  distort: svg(`<path d="M4 6l12-2-2 11-9 1z"/>${dot(16, 4)}`),
  perspective: svg('<path d="M7 5h6l4 10H3zM10 5v10M5.200 9.500h9.600"/>'),
  warp: svg('<path d="M3 8c4-5 10-5 14 0l-2.500 7c-2.500-3-6.500-3-9 0zM10 4.300v8.400M4.200 11.500c3.300-3.800 8.300-3.800 11.600 0"/>'),
  rotate: svg('<path d="M3 2.500V11.500H12M3 5.500a6 6 0 016 6"/>', 14),
  skewH: svg('<path d="M4.500 3.500h8l-3 7h-8z"/>', 14),
  skewV: svg('<path d="M3.500 1.500v8l7 3v-8z"/>', 14),
  flipH: svg('<path d="M8 2v12" stroke-dasharray="1.500 2"/><path d="M6 4.500v7H2zM10 4.500v7h4z"/>', 16),
  flipV: svg('<path d="M2 8h12" stroke-dasharray="1.500 2"/><path d="M4.500 6h7V2zM4.500 10h7v4z"/>', 16),
  ccw: svg('<path d="M3 5.500h6.500a4 4 0 010 8H6M5.500 3L3 5.500 5.500 8"/>', 16),
  cw: svg('<path d="M13 5.500H6.500a4 4 0 000 8H10M10.500 3L13 5.500 10.500 8"/>', 16),
};

export const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round"><g id="a" stroke="#fff" stroke-width="4"><path d="M5 15a8 8 0 0114-5M19 5v5h-5"/></g><path stroke="#000" stroke-width="1.700" d="M5 15a8 8 0 0114-5M19 5v5h-5"/></svg>')}") 12 12, crosshair`;

/** A thumbnail drawn with the real warp function. */
export function warpIcon(style: Preset | 'none' | 'custom'): string {
  const W = 38, H = 26, aspect = 1.8;
  const warp = style === 'custom'
    ? (p: V) => v(p.x + 0.1 * Math.sin(p.y * 5), p.y + 0.16 * Math.sin(p.x * 5 + 0.6))
    : makeWarp({ ...NO_WARP, style, bend: style === 'twist' ? 0.6 : 0.5 }, aspect) ?? ((p: V) => p);
  const lines: V[][] = [], N = 20;
  for (const t of [0, 1 / 3, 2 / 3, 1]) {
    lines.push(Array.from({ length: N + 1 }, (_, i) => warp(v(i / N, t))), Array.from({ length: N + 1 }, (_, i) => warp(v(t, i / N))));
  }
  const pts = lines.map((l) => l.map((p) => v(p.x * aspect, p.y))), b = bounds(pts.flat());
  const k = Math.min((W - 4) / b.w, (H - 4) / b.h, 18);
  const at = (p: V) => `${((p.x - b.x - b.w / 2) * k + W / 2).toFixed(1)} ${((p.y - b.y - b.h / 2) * k + H / 2).toFixed(1)}`;
  const d = (i: number) => `M${pts[i].map(at).join('L')}`;
  return `<svg viewBox="0 0 ${W} ${H}" fill="none" stroke="currentColor" aria-hidden="true"><path opacity=".4" stroke-width=".8" d="${[2, 3, 4, 5].map(d).join('')}"/><path stroke-width="1.2" stroke-linejoin="round" d="${[0, 1, 6, 7].map(d).join('')}"/></svg>`;
}
