/** Minimal WebGL2 helpers: programs with cached uniforms, textures and render targets. */

export type GL = WebGL2RenderingContext;

export class Program {
  readonly prog: WebGLProgram;
  private locs = new Map<string, WebGLUniformLocation | null>();
  constructor(
    private gl: GL,
    vert: string,
    frag: string,
    readonly name: string
  ) {
    const vs = compile(gl, gl.VERTEX_SHADER, vert, name);
    const fs = compile(gl, gl.FRAGMENT_SHADER, frag, name);
    const p = gl.createProgram();
    if (!p) throw new Error("createProgram failed");
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, "aPos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Link failed (${name}): ${gl.getProgramInfoLog(p) ?? ""}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.prog = p;
  }
  use(): this {
    this.gl.useProgram(this.prog);
    return this;
  }
  loc(n: string): WebGLUniformLocation | null {
    let l = this.locs.get(n);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.prog, n);
      this.locs.set(n, l);
    }
    return l;
  }
  f1(n: string, v: number): this {
    this.gl.uniform1f(this.loc(n), v);
    return this;
  }
  f2(n: string, a: number, b: number): this {
    this.gl.uniform2f(this.loc(n), a, b);
    return this;
  }
  f3(n: string, a: number, b: number, c: number): this {
    this.gl.uniform3f(this.loc(n), a, b, c);
    return this;
  }
  f4(n: string, a: number, b: number, c: number, d: number): this {
    this.gl.uniform4f(this.loc(n), a, b, c, d);
    return this;
  }
  i1(n: string, v: number): this {
    this.gl.uniform1i(this.loc(n), v);
    return this;
  }
  f1v(n: string, v: Float32Array | number[]): this {
    this.gl.uniform1fv(this.loc(n), v);
    return this;
  }
  f4v(n: string, v: Float32Array | number[]): this {
    this.gl.uniform4fv(this.loc(n), v);
    return this;
  }
  i4v(n: string, v: Int32Array | number[]): this {
    this.gl.uniform4iv(this.loc(n), v);
    return this;
  }
  /** Bind a texture to a unit and the named sampler. */
  tex(n: string, unit: number, t: WebGLTexture | null): this {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(this.loc(n), unit);
    return this;
  }
  dispose(): void {
    this.gl.deleteProgram(this.prog);
  }
}

function compile(gl: GL, type: number, src: string, name: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error("createShader failed");
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(s) ?? "";
    throw new Error(`Shader compile failed (${name}): ${log}`);
  }
  return s;
}

export interface TexFormat {
  internal: number;
  format: number;
  type: number;
}

export class Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  constructor(
    private gl: GL,
    public width: number,
    public height: number,
    readonly fmt: TexFormat,
    filter: number = gl.LINEAR
  ) {
    const t = gl.createTexture();
    const f = gl.createFramebuffer();
    if (!t || !f) throw new Error("Failed to allocate render target");
    this.tex = t;
    this.fbo = f;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt.internal, width, height, 0, fmt.format, fmt.type, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      throw new Error(`Framebuffer incomplete: 0x${status.toString(16)}`);
    }
  }
  bind(): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fbo);
    this.gl.viewport(0, 0, this.width, this.height);
  }
  dispose(): void {
    this.gl.deleteTexture(this.tex);
    this.gl.deleteFramebuffer(this.fbo);
  }
}

/** A pool keyed by name that reallocates only when size/format changes. */
export class TargetPool {
  private map = new Map<string, Target>();
  constructor(private gl: GL) {}
  get(name: string, w: number, h: number, fmt: TexFormat, filter?: number): Target {
    const t = this.map.get(name);
    if (t && t.width === w && t.height === h && t.fmt === fmt) return t;
    t?.dispose();
    const nt = new Target(this.gl, w, h, fmt, filter);
    this.map.set(name, nt);
    return nt;
  }
  peek(name: string): Target | undefined {
    return this.map.get(name);
  }
  drop(name: string): void {
    this.map.get(name)?.dispose();
    this.map.delete(name);
  }
  clear(): void {
    this.map.forEach(t => t.dispose());
    this.map.clear();
  }
}

export function createQuad(gl: GL): WebGLVertexArrayObject {
  const vao = gl.createVertexArray();
  const buf = gl.createBuffer();
  if (!vao || !buf) throw new Error("Failed to create quad");
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return vao;
}

export function createTexture(gl: GL, filter: number = gl.LINEAR): WebGLTexture {
  const t = gl.createTexture();
  if (!t) throw new Error("createTexture failed");
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.LINEAR_MIPMAP_LINEAR ? gl.LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}
