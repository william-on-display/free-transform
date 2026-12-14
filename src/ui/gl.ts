// Draws pictures through a warp: a fine grid of triangles on the GPU.
import { v, type Rect, type V } from '../core/geom.ts';
import type { Picture } from '../core/protocol.ts';
import type { Map2 } from '../core/warp.ts';

const VERT = `#version 300 es
in vec2 pos; in vec2 uv; uniform vec4 view; out vec2 t;
void main() { t = uv; gl_Position = vec4(pos * view.xy + view.zw, 0., 1.); }`;
const FRAG = `#version 300 es
precision highp float; in vec2 t; uniform sampler2D img; uniform float alpha; out vec4 o;
void main() { o = texture(img, t) * alpha; }`;

const PAD = 2;

export interface Sprite { tex: WebGLTexture; rect: Rect }

export class Painter {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private at: Record<'view' | 'img' | 'alpha', WebGLUniformLocation>;
  private posBuf: WebGLBuffer;
  private cells = 0;
  private count = 0;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('This plugin needs WebGL, which is turned off in this browser');
    this.canvas = canvas;
    this.gl = gl;
    const prog = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'Shader error');
      gl.attachShader(prog, s);
    }
    gl.bindAttribLocation(prog, 0, 'pos');
    gl.bindAttribLocation(prog, 1, 'uv');
    gl.linkProgram(prog);
    gl.useProgram(prog);
    this.at = { view: gl.getUniformLocation(prog, 'view')!, img: gl.getUniformLocation(prog, 'img')!, alpha: gl.getUniformLocation(prog, 'alpha')! };
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.posBuf = gl.createBuffer()!;
    this.grid(72);
  }

  get maxSize() { return Math.min(4096, this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number); }

  private grid(cells: number) {
    if (cells === this.cells) return;
    const gl = this.gl, n = cells + 1, uv = new Float32Array(n * n * 2), idx = new Uint32Array(cells * cells * 6);
    let k = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { uv[k++] = i / cells; uv[k++] = j / cells; }
    k = 0;
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      idx.set([a, a + 1, a + n, a + 1, a + n + 1, a + n], k);
      k += 6;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.cells = cells;
    this.count = idx.length;
  }

  async load(p: Picture): Promise<Sprite> {
    const gl = this.gl;
    const img = await createImageBitmap(new Blob([p.bytes as BlobPart], { type: 'image/png' }));
    // A clear margin lets texture filtering smooth the picture's outer edge.
    const c = document.createElement('canvas');
    c.width = img.width + PAD * 2;
    c.height = img.height + PAD * 2;
    c.getContext('2d')!.drawImage(img, PAD, PAD);
    const px = (p.rect.w / img.width) * PAD, py = (p.rect.h / img.height) * PAD;
    img.close();
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const ani = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ani) gl.texParameterf(gl.TEXTURE_2D, ani.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return { tex, rect: { x: p.rect.x - px, y: p.rect.y - py, w: p.rect.w + px * 2, h: p.rect.h + py * 2 } };
  }

  free(s: Sprite) { this.gl.deleteTexture(s.tex); }

  clear() {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Grid corners after warping, in page units. */
  mesh(s: Sprite, map: Map2, cells = 72): V[] {
    const out: V[] = [], r = s.rect;
    for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) out.push(map(v(r.x + (i / cells) * r.w, r.y + (j / cells) * r.h)));
    return out;
  }

  /** `view` is the page rectangle the canvas shows. */
  draw(s: Sprite, mesh: V[], view: Rect, alpha = 1) {
    const gl = this.gl, data = new Float32Array(mesh.length * 2);
    this.grid(Math.round(Math.sqrt(mesh.length)) - 1);
    // Subtract the view here, in doubles: pages can be far larger than floats like.
    mesh.forEach((p, i) => { data[i * 2] = (p.x - view.x) / view.w; data[i * 2 + 1] = (p.y - view.y) / view.h; });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    gl.uniform1i(this.at.img, 0);
    gl.uniform1f(this.at.alpha, alpha);
    gl.uniform4f(this.at.view, 2, -2, -1, 1);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
  }
}

let offscreen: Painter | null = null;

/** Full-quality warp of one picture, for placing back in Figma. */
export async function warpPicture(p: Picture, map: Map2, resolution: number): Promise<Picture> {
  offscreen ??= new Painter(document.createElement('canvas'));
  const s = await offscreen.load(p);
  try {
    const mesh = offscreen.mesh(s, map, 160);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of mesh) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    const k = Math.min(resolution, offscreen.maxSize / Math.max(x1 - x0, y1 - y0));
    const w = Math.max(1, Math.ceil((x1 - x0) * k)), h = Math.max(1, Math.ceil((y1 - y0) * k));
    const c = offscreen.canvas;
    c.width = Math.min(w, offscreen.maxSize);
    c.height = Math.min(h, offscreen.maxSize);
    const rect = { x: x0, y: y0, w: c.width / k, h: c.height / k };
    offscreen.clear();
    offscreen.draw(s, mesh, rect);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    if (!blob) throw new Error('The warped image is too large');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), rect };
  } finally {
    offscreen.free(s);
  }
}
