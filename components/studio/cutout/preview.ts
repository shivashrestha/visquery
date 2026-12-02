// WebGL2 preview for the cut-out editor. The photo and the mask live on the GPU as two textures;
// every brush stroke re-uploads only the rectangle it touched, and the composite (cut-out over a
// colour or a checkerboard, the mask view, and the before/after wipe) is one fragment shader, so
// the preview stays smooth at 2048 px on any laptop.

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_photo;
uniform sampler2D u_mask;
uniform int u_view;        // 0 cut-out, 1 mask over the photo
uniform int u_checker;     // 1: transparent background shown as a checkerboard
uniform vec3 u_bg;
uniform vec3 u_check_a;
uniform vec3 u_check_b;
uniform vec3 u_tint;       // colour of removed areas in the mask view
uniform float u_cell;      // checker cell, device px
uniform float u_wipe;      // 0..1: left of it shows the untouched photo; 0 = off
uniform float u_px;        // one device pixel in uv.x

void main() {
  vec3 p = texture(u_photo, v_uv).rgb;
  float a = texture(u_mask, v_uv).r;
  vec3 col;
  if (u_view == 1) {
    vec3 removed = mix(p * 0.45, u_tint, 0.55);
    col = mix(removed, p, a);
  } else {
    vec3 bg = u_bg;
    if (u_checker == 1) {
      vec2 c = floor(gl_FragCoord.xy / u_cell);
      bg = mod(c.x + c.y, 2.0) < 1.0 ? u_check_a : u_check_b;
    }
    col = mix(bg, p, a);
  }
  if (u_wipe > 0.0) {
    if (v_uv.x < u_wipe) col = p;
    if (abs(v_uv.x - u_wipe) < u_px) col = vec3(1.0);
  }
  o = vec4(col, 1.0);
}`;

export interface PreviewState {
  view: 'cutout' | 'mask';
  /** null: transparent (checkerboard) */
  background: [number, number, number] | null;
  wipe: number;
  checker: [[number, number, number], [number, number, number]];
  tint: [number, number, number];
}

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader failed');
  return s;
}

export class Preview {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private photo: WebGLTexture;
  private mask: WebGLTexture;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  width = 0;
  height = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link failed');
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    for (const n of ['u_photo', 'u_mask', 'u_view', 'u_checker', 'u_bg', 'u_check_a', 'u_check_b', 'u_tint', 'u_cell', 'u_wipe', 'u_px'])
      this.loc[n] = gl.getUniformLocation(prog, n);
    this.photo = this.texture(0);
    this.mask = this.texture(1);
    gl.uniform1i(this.loc.u_photo, 0);
    gl.uniform1i(this.loc.u_mask, 1);
  }

  private texture(unit: number) {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  setPhoto(src: TexImageSource, width: number, height: number) {
    const gl = this.gl;
    this.width = width;
    this.height = height;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.photo);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(width * height).fill(255));
  }

  /** Upload mask values (one byte per pixel) for the rectangle x, y, w, h. */
  setMask(values: Uint8Array, x = 0, y = 0, w = this.width, h = this.height) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RED, gl.UNSIGNED_BYTE, values);
  }

  draw(s: PreviewState) {
    const gl = this.gl;
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const ch = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    gl.viewport(0, 0, cw, ch);
    gl.useProgram(this.prog);
    gl.uniform1i(this.loc.u_view, s.view === 'mask' ? 1 : 0);
    gl.uniform1i(this.loc.u_checker, s.background ? 0 : 1);
    gl.uniform3fv(this.loc.u_bg, (s.background ?? [0, 0, 0]).map((v) => v / 255));
    gl.uniform3fv(this.loc.u_check_a, s.checker[0].map((v) => v / 255));
    gl.uniform3fv(this.loc.u_check_b, s.checker[1].map((v) => v / 255));
    gl.uniform3fv(this.loc.u_tint, s.tint.map((v) => v / 255));
    gl.uniform1f(this.loc.u_cell, Math.round(10 * dpr));
    gl.uniform1f(this.loc.u_wipe, s.wipe);
    gl.uniform1f(this.loc.u_px, dpr / cw);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.photo);
    gl.deleteTexture(this.mask);
    gl.deleteProgram(this.prog);
  }
}
