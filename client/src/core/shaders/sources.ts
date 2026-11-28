/**
 * GLSL ES 3.00 sources for the LumaAI pipeline. See docs/color-pipeline.md.
 * Conventions: image coordinates have y pointing down; FBO row 0 stores the
 * image's top row, so `vUv` maps directly to image coordinates in every
 * offscreen pass. Only the display pass flips for the default framebuffer.
 */

export const VERT = /* glsl */ `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float luma(vec3 c) { return dot(c, LUMA); }
vec3 toLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 toSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 toP(vec3 c) { return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); }
vec3 fromP(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
float toP1(float c) { return pow(max(c, 0.0), 1.0 / 2.2); }
float fromP1(float c) { return pow(max(c, 0.0), 2.2); }
vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

/** Geometry mapping shared by passes that need source coordinates. */
const GEOMETRY = /* glsl */ `
uniform vec2 uOSize;
uniform int uRot;
uniform vec2 uFlip;
uniform vec4 uCrop;
uniform vec2 uCS;
uniform float uScale;
uniform vec3 uKeys; // kv, kh, kd
uniform vec4 uTile; // crop-space region rendered by this pass (x, y, w, h)
vec2 cropToSource(vec2 q) {
  float hf = max(uOSize.x, uOSize.y) * 0.5;
  vec2 p = (uCrop.xy + q * uCrop.zw) * uOSize - uOSize * 0.5;
  vec2 v = vec2(uCS.x * p.x + uCS.y * p.y, -uCS.y * p.x + uCS.x * p.y) / uScale / hf;
  float w = 1.0 + uKeys.x * v.y + uKeys.y * v.x;
  v /= w;
  float r2 = dot(v, v);
  v *= 1.0 + uKeys.z * r2;
  vec2 o = (v * hf + uOSize * 0.5) / uOSize;
  if (uFlip.x > 0.5) o.x = 1.0 - o.x;
  if (uFlip.y > 0.5) o.y = 1.0 - o.y;
  if (uRot == 1) return vec2(o.y, 1.0 - o.x);
  if (uRot == 2) return vec2(1.0 - o.x, 1.0 - o.y);
  if (uRot == 3) return vec2(1.0 - o.y, o.x);
  return o;
}
vec2 cropUv() { return uTile.xy + vUv * uTile.zw; }
`;

/* ------------------------------------------------------------------------- */
/* P1: prep — heal, linearize, CA, geometry                                  */
/* ------------------------------------------------------------------------- */
export const PREP_FRAG =
  HEADER +
  GEOMETRY +
  /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uSrcSize;
uniform float uLod;
uniform vec2 uCA;
uniform int uHealN;
uniform vec4 uHealA[48];
uniform vec4 uHealB[48];
vec3 srcAt(vec2 s) { return toLin(textureLod(uSrc, s, uLod).rgb); }
vec3 srcCA(vec2 s) {
  if (uCA.x == 0.0 && uCA.y == 0.0) return srcAt(s);
  vec2 c = vec2(0.5);
  float r = toLin(textureLod(uSrc, c + (s - c) * (1.0 + uCA.x), uLod).rgb).r;
  float g = toLin(textureLod(uSrc, s, uLod).rgb).g;
  float b = toLin(textureLod(uSrc, c + (s - c) * (1.0 + uCA.y), uLod).rgb).b;
  return vec3(r, g, b);
}
void main() {
  vec2 s = cropToSource(cropUv());
  if (s.x < -0.002 || s.y < -0.002 || s.x > 1.002 || s.y > 1.002) {
    outColor = vec4(0.0, 0.0, 0.0, 0.0);
    return;
  }
  s = clamp(s, vec2(0.0), vec2(1.0));
  vec3 c = srcCA(s);
  float md = max(uSrcSize.x, uSrcSize.y);
  vec2 aspect = uSrcSize / md;
  for (int i = 0; i < 48; i++) {
    if (i >= uHealN) break;
    vec4 A = uHealA[i];
    vec4 B = uHealB[i];
    float dist = length((s - A.xy) * aspect) / A.z;
    if (dist < 1.0) {
      float fe = clamp(A.w, 0.01, 1.0);
      float wgt = (1.0 - smoothstep(1.0 - fe, 1.0, dist)) * B.z;
      vec2 ss = clamp(s + (B.xy - A.xy), vec2(0.0), vec2(1.0));
      vec3 cs = srcAt(ss);
      if (B.w < 0.5) {
        float lod = max(uLod, log2(max(1.0, A.z * md * 0.5)));
        vec3 ld = toLin(textureLod(uSrc, s, lod).rgb);
        vec3 ls = toLin(textureLod(uSrc, ss, lod).rgb);
        cs = cs * clamp((ld + 0.002) / (ls + 0.002), vec3(0.2), vec3(5.0));
      }
      c = mix(c, cs, wgt);
    }
  }
  outColor = vec4(c, 1.0);
}`;

/* ------------------------------------------------------------------------- */
/* B: low-resolution analysis + gaussian blur                                */
/* ------------------------------------------------------------------------- */
export const DOWN_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D uTex;
uniform vec2 uTexel; // texel of source
void main() {
  vec3 acc = vec3(0.0);
  float mn = 0.0;
  for (int y = -1; y <= 2; y++) {
    for (int x = -1; x <= 2; x++) {
      vec3 c = texture(uTex, vUv + (vec2(float(x), float(y)) - 0.5) * uTexel).rgb;
      acc += c;
      mn += min(c.r, min(c.g, c.b));
    }
  }
  acc /= 16.0;
  mn /= 16.0;
  // R: luma, G: dark channel, B/A unused
  outColor = vec4(luma(acc), mn, 0.0, 1.0);
}`;

export const BLUR_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D uTex;
uniform vec2 uDir;   // texel step * direction
uniform float uSigma; // in taps
void main() {
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  int r = int(ceil(uSigma * 2.5));
  for (int i = -40; i <= 40; i++) {
    if (i < -r || i > r) continue;
    float fi = float(i);
    float w = exp(-0.5 * fi * fi / (uSigma * uSigma));
    acc += texture(uTex, vUv + uDir * fi) * w;
    wsum += w;
  }
  outColor = acc / wsum;
}`;

/* ------------------------------------------------------------------------- */
/* P2: main global color pipeline                                            */
/* ------------------------------------------------------------------------- */
export const MAIN_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D uWork;
uniform vec2 uWorkTexel;
uniform sampler2D uBlurA; // local base (clarity / highlights-shadows)
uniform sampler2D uBlurB; // wide (dehaze)
uniform vec4 uTile;       // crop-space region (for sampling blur textures)
uniform sampler2D uCurve; // 1024x1 RGBA
uniform sampler2D uLut;   // 3D LUT atlas
uniform float uLutSize;
uniform float uLutAmount;
uniform vec3 uWb;
uniform float uExposure;
uniform vec4 uTone;   // highlights, shadows, whites, blacks  (-1..1)
uniform float uContrast;
uniform vec3 uLocal;  // texture, clarity, dehaze (-1..1)
uniform float uDetailScale; // proxy pixel scale (1 at full res)
uniform vec2 uVibSat; // vibrance, saturation (-1..1)
uniform float uHslOn;
uniform float uHslHue[8];
uniform float uHslSat[8];
uniform float uHslLum[8];
uniform vec4 uCgSh;
uniform vec4 uCgMid;
uniform vec4 uCgHi;
uniform vec4 uCgGlobal;
uniform vec2 uCgBlend; // blending, balance
uniform float uCurveOn;

const float CENTERS[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 280.0, 320.0);

float hslWeight(float hue, int i) {
  float c = CENTERS[i];
  float d = mod(hue - c + 540.0, 360.0) - 180.0;
  float nx = mod(CENTERS[(i + 1) % 8] - c + 360.0, 360.0);
  float pv = mod(c - CENTERS[(i + 7) % 8] + 360.0, 360.0);
  float span = d >= 0.0 ? nx : pv;
  float t = abs(d) / span;
  return t < 1.0 ? 0.5 + 0.5 * cos(3.14159265 * t) : 0.0;
}

vec3 sampleLut(vec3 c) {
  float n = uLutSize;
  vec3 x = clamp(c, 0.0, 1.0) * (n - 1.0);
  float b0 = floor(x.b);
  float b1 = min(b0 + 1.0, n - 1.0);
  float fb = x.b - b0;
  vec2 uv0 = vec2((x.r + 0.5 + b0 * n) / (n * n), (x.g + 0.5) / n);
  vec2 uv1 = vec2((x.r + 0.5 + b1 * n) / (n * n), (x.g + 0.5) / n);
  return mix(texture(uLut, uv0).rgb, texture(uLut, uv1).rgb, fb);
}

float contrastCurve(float x, float k) {
  const float pv = 0.46;
  x = clamp(x, 0.0, 1.0);
  return x < pv ? pv * pow(x / pv, k) : 1.0 - (1.0 - pv) * pow((1.0 - x) / (1.0 - pv), k);
}

void main() {
  vec4 w = texture(uWork, vUv);
  vec3 c = w.rgb;
  float alpha = w.a;
  vec2 q = uTile.xy + vUv * uTile.zw;
  vec4 bA = texture(uBlurA, q);
  vec4 bB = texture(uBlurB, q);
  float gain = exp2(uExposure);

  // White balance + exposure (linear light)
  c *= uWb * gain;
  float baseL = max(bA.r * gain, 1e-5);

  // Texture (fine local contrast) using a small in-shader kernel
  if (uLocal.x != 0.0) {
    vec2 o = uWorkTexel * max(1.0, 2.0 * uDetailScale);
    float ls = (luma(texture(uWork, vUv + vec2(o.x, 0.0)).rgb) + luma(texture(uWork, vUv - vec2(o.x, 0.0)).rgb) +
                luma(texture(uWork, vUv + vec2(0.0, o.y)).rgb) + luma(texture(uWork, vUv - vec2(0.0, o.y)).rgb)) * 0.25;
    ls = max(ls * luma(uWb) * gain, 1e-5);
    float L = max(luma(c), 1e-5);
    float d = clamp(log2(L / ls), -1.5, 1.5);
    c *= exp2(uLocal.x * 0.9 * d);
  }

  // Clarity (mid-frequency local contrast vs. blurred base)
  float L = max(luma(c), 1e-6);
  if (uLocal.y != 0.0) {
    float d = clamp(log2(L / baseL), -3.0, 3.0);
    float p = toP1(L);
    float mid = smoothstep(0.0, 0.25, p) * (1.0 - smoothstep(0.75, 1.0, p));
    c *= exp2(uLocal.y * 0.55 * d * mid);
    L = max(luma(c), 1e-6);
  }

  // Dehaze (dark channel prior on the wide blur)
  if (uLocal.z != 0.0) {
    float dark = clamp(bB.g * gain, 0.0, 1.0);
    float A = 0.95;
    if (uLocal.z > 0.0) {
      float t = max(1.0 - uLocal.z * 0.85 * dark / A, 0.25);
      c = max((c - A * (1.0 - t)) / t, vec3(0.0));
      c *= 1.0 + uLocal.z * 0.15; // compensate darkening
    } else {
      c = mix(c, vec3(A * 0.75), -uLocal.z * 0.45);
    }
    L = max(luma(c), 1e-6);
  }

  // Highlights / shadows / whites / blacks in perceptual luminance
  if (uTone != vec4(0.0)) {
    float p = toP1(L);
    float pb = mix(p, toP1(baseL * (L / max(luma(w.rgb * uWb * gain), 1e-6))), 0.55);
    float ws = 1.0 - smoothstep(0.02, 0.62, pb);
    float wh = smoothstep(0.38, 0.98, pb);
    float sh = uTone.y;
    float hi = uTone.x;
    p += sh > 0.0 ? sh * 0.32 * ws * (1.0 - p) : sh * 0.45 * ws * p;
    p += hi < 0.0 ? hi * 0.42 * wh * p * smoothstep(0.2, 1.0, p) : hi * 0.3 * wh * (1.15 - p);
    float wp = 1.0 - 0.28 * uTone.z;
    float bp = -0.1 * uTone.w;
    float lev = (p - bp) / max(wp - bp, 0.05);
    float wW = smoothstep(0.25, 1.0, p);
    float wB = 1.0 - smoothstep(0.0, 0.55, p);
    float pw = mix(p, (p) / max(wp, 0.05), wW * step(0.001, abs(uTone.z)));
    p = mix(pw, mix(pw, lev, wB), step(0.001, abs(uTone.w)));
    float nL = fromP1(max(p, 0.0));
    c *= nL / L;
  }

  // Into perceptual RGB for contrast, curves and color work
  vec3 pc = toP(c);
  if (uContrast != 0.0) {
    float k = exp2(uContrast * 0.85);
    float y0 = luma(pc);
    float y1 = contrastCurve(y0, k);
    // apply as luminance ratio blended with per-channel for natural saturation
    vec3 perCh = vec3(contrastCurve(pc.r, k), contrastCurve(pc.g, k), contrastCurve(pc.b, k));
    vec3 lumOnly = pc * (y1 / max(y0, 1e-5));
    pc = mix(lumOnly, perCh, 0.5);
  }

  // Highlight shoulder: roll off overs before the curve LUT
  pc = mix(pc, 1.0 - (1.0 - 0.9) * exp(-(pc - 0.9) / 0.1), step(0.9, pc));

  if (uCurveOn > 0.5) {
    vec3 x = clamp(pc, 0.0, 1.0);
    float r = texture(uCurve, vec2(x.r * (1023.0 / 1024.0) + 0.5 / 1024.0, 0.5)).r;
    float g = texture(uCurve, vec2(x.g * (1023.0 / 1024.0) + 0.5 / 1024.0, 0.5)).g;
    float b = texture(uCurve, vec2(x.b * (1023.0 / 1024.0) + 0.5 / 1024.0, 0.5)).b;
    pc = vec3(r, g, b);
  }

  // HSL / color mixer
  if (uHslOn > 0.5) {
    vec3 hsv = rgb2hsv(clamp(pc, 0.0, 1.0));
    float hue = hsv.x * 360.0;
    float dh = 0.0, ds = 0.0, dl = 0.0;
    for (int i = 0; i < 8; i++) {
      float wt = hslWeight(hue, i);
      dh += wt * uHslHue[i];
      ds += wt * uHslSat[i];
      dl += wt * uHslLum[i];
    }
    float chroma = clamp(hsv.y * 1.6, 0.0, 1.0);
    hsv.x = fract(hsv.x + dh * (30.0 / 360.0) * chroma);
    hsv.y = clamp(hsv.y * (1.0 + ds * (ds > 0.0 ? 0.8 : 1.0)), 0.0, 1.0);
    vec3 rgb = hsv2rgb(hsv);
    float yl = luma(rgb);
    float target = yl * (1.0 + dl * 0.6 * chroma);
    pc = rgb + (target - yl);
    pc = mix(pc, rgb * (target / max(yl, 1e-4)), 0.5);
  }

  // Color grading (3-way + global)
  if (uCgSh != vec4(0.0) || uCgMid != vec4(0.0) || uCgHi != vec4(0.0) || uCgGlobal != vec4(0.0)) {
    float y = clamp(luma(pc), 0.0, 1.0);
    float bal = uCgBlend.y * 0.25;
    float bw = 0.15 + uCgBlend.x * 0.35;
    float wsh = 1.0 - smoothstep(0.33 + bal - bw, 0.33 + bal + bw, y);
    float whi = smoothstep(0.67 + bal - bw, 0.67 + bal + bw, y);
    float wmd = clamp(1.0 - wsh - whi, 0.0, 1.0);
    pc += uCgSh.rgb * wsh + uCgMid.rgb * wmd + uCgHi.rgb * whi + uCgGlobal.rgb;
    pc += (uCgSh.a * wsh + uCgMid.a * wmd + uCgHi.a * whi + uCgGlobal.a) * 0.2;
  }

  // Vibrance + saturation (vibrance protects skin and saturated colors)
  if (uVibSat != vec2(0.0)) {
    float y = luma(pc);
    vec3 hsv = rgb2hsv(clamp(pc, 0.0, 1.0));
    float hue = hsv.x * 360.0;
    float skin = smoothstep(5.0, 20.0, hue) * (1.0 - smoothstep(40.0, 55.0, hue));
    float v = uVibSat.x * (1.0 - clamp(hsv.y * 1.4, 0.0, 1.0)) * (1.0 - 0.55 * skin * step(0.0, uVibSat.x));
    float s = uVibSat.y;
    pc = y + (pc - y) * max(0.0, 1.0 + s + v * 1.2);
  }

  // 3D LUT (expects sRGB-encoded input)
  if (uLutAmount > 0.0) {
    vec3 lin = fromP(clamp(pc, 0.0, 1.0));
    vec3 lut = toLin(sampleLut(toSrgb(lin)));
    pc = mix(pc, toP(lut), uLutAmount);
  }

  outColor = vec4(fromP(pc), alpha);
}`;

/* ------------------------------------------------------------------------- */
/* P3: local adjustment mask pass                                            */
/* ------------------------------------------------------------------------- */
export const LOCAL_FRAG =
  HEADER +
  GEOMETRY +
  /* glsl */ `
uniform sampler2D uImg;      // current linear image
uniform vec2 uImgTexel;
uniform sampler2D uBlurA;
uniform vec2 uSrcAspect;     // source w/h normalized by max
uniform int uCompN;
uniform ivec4 uCompMeta[8];  // type, op, invert, texIndex
uniform vec4 uCompA[8];
uniform vec4 uCompB[8];
uniform vec4 uCompC[8];
uniform sampler2D uMaskTex0;
uniform sampler2D uMaskTex1;
uniform sampler2D uMaskTex2;
uniform sampler2D uMaskTex3;
uniform float uMaskInvert;
uniform float uMaskAmount;
uniform int uMode;           // 0 = apply adjustments, 1 = output mask alpha only
uniform vec3 uLWb;           // white balance multipliers
uniform float uLExposure;
uniform float uLContrast;
uniform vec4 uLTone;         // highlights, shadows, whites, blacks
uniform vec4 uLColor;        // saturation, clarity, dehaze, hue(deg/180)
uniform vec2 uLDetail;       // texture, sharpness
uniform float uDetailScale;

float maskTex(int idx, vec2 s) {
  if (idx == 0) return texture(uMaskTex0, s).r;
  if (idx == 1) return texture(uMaskTex1, s).r;
  if (idx == 2) return texture(uMaskTex2, s).r;
  return texture(uMaskTex3, s).r;
}

float colorDist(vec3 a, vec3 b) {
  vec3 ca = a / max(a.r + a.g + a.b, 1e-3);
  vec3 cb = b / max(b.r + b.g + b.b, 1e-3);
  float chroma = distance(ca, cb) * 1.5;
  float lum = abs(luma(a) - luma(b)) * 0.6;
  return chroma + lum;
}
float componentAlpha(int i, vec2 s, vec3 lin) {
  ivec4 m = uCompMeta[i];
  vec4 A = uCompA[i];
  vec4 B = uCompB[i];
  vec4 C = uCompC[i];
  float a = 0.0;
  vec2 sp = s * uSrcAspect;
  if (m.x == 0 || m.x == 5) { // brush / ai: textures in source space
    a = maskTex(m.w, s);
  } else if (m.x == 1) { // linear: A = x0,y0,x1,y1 (source normalized)
    vec2 p0 = A.xy * uSrcAspect;
    vec2 p1 = A.zw * uSrcAspect;
    vec2 d = p1 - p0;
    float t = dot(sp - p0, d) / max(dot(d, d), 1e-8);
    a = 1.0 - smoothstep(0.0, 1.0, t);
  } else if (m.x == 2) { // radial: A = cx,cy,rx,ry  B = cos,sin,feather
    vec2 d = sp - A.xy * uSrcAspect;
    vec2 r = vec2(B.x * d.x + B.y * d.y, -B.y * d.x + B.x * d.y);
    float dist = length(r / max(A.zw, vec2(1e-4)));
    float fe = clamp(B.z, 0.001, 1.0);
    a = 1.0 - smoothstep(1.0 - fe, 1.0, dist);
  } else if (m.x == 3) { // luminance: A = min, max, feather
    float y = toP1(luma(lin));
    float f = max(A.z, 0.001);
    a = smoothstep(A.x - f, A.x + f, y) * (1.0 - smoothstep(A.y - f, A.y + f, y));
    if (A.y >= 0.999) a = smoothstep(A.x - f, A.x + f, y);
    if (A.x <= 0.001) a = 1.0 - smoothstep(A.y - f, A.y + f, y);
  } else if (m.x == 4) { // color: B.xyz/C.xyz samples (perceptual), A.x tolerance, A.y count
    vec3 pc = toP(lin);
    vec3 s0 = B.xyz;
    vec3 s1 = C.xyz;
    vec3 s2 = vec3(B.w, C.w, A.z);
    float best = colorDist(pc, s0);
    if (A.y > 1.5) best = min(best, colorDist(pc, s1));
    if (A.y > 2.5) best = min(best, colorDist(pc, s2));
    float tol = A.x;
    a = 1.0 - smoothstep(tol * 0.5, tol, best);
  }
  if (m.z == 1) a = 1.0 - a;
  return clamp(a, 0.0, 1.0);
}

float contrastCurve(float x, float k) {
  const float pv = 0.46;
  x = clamp(x, 0.0, 1.0);
  return x < pv ? pv * pow(x / pv, k) : 1.0 - (1.0 - pv) * pow((1.0 - x) / (1.0 - pv), k);
}

void main() {
  vec4 src = texture(uImg, vUv);
  vec2 q = cropUv();
  vec2 s = cropToSource(q);
  float alpha = 0.0;
  bool first = true;
  for (int i = 0; i < 8; i++) {
    if (i >= uCompN) break;
    float a = componentAlpha(i, s, src.rgb);
    int op = uCompMeta[i].y;
    if (first) { alpha = op == 1 ? 0.0 : a; first = false; }
    else if (op == 0) alpha = max(alpha, a);
    else if (op == 1) alpha = alpha * (1.0 - a);
    else alpha = alpha * a;
  }
  if (uMaskInvert > 0.5) alpha = 1.0 - alpha;
  alpha *= uMaskAmount;
  if (uMode == 1) { outColor = vec4(alpha, alpha, alpha, 1.0); return; }
  if (alpha <= 0.0005) { outColor = src; return; }

  vec3 c = src.rgb * uLWb * exp2(uLExposure);
  float L = max(luma(c), 1e-6);
  // clarity / texture / sharpness against local bases
  float baseL = max(texture(uBlurA, q).r * exp2(uLExposure), 1e-5);
  if (uLColor.y != 0.0) {
    float d = clamp(log2(L / baseL), -3.0, 3.0);
    c *= exp2(uLColor.y * 0.55 * d);
  }
  if (uLDetail.x != 0.0 || uLDetail.y != 0.0) {
    vec2 o = uImgTexel * max(1.0, 1.5 * uDetailScale);
    vec3 n = (texture(uImg, vUv + vec2(o.x, 0.0)).rgb + texture(uImg, vUv - vec2(o.x, 0.0)).rgb +
              texture(uImg, vUv + vec2(0.0, o.y)).rgb + texture(uImg, vUv - vec2(0.0, o.y)).rgb) * 0.25;
    float ln = max(luma(n), 1e-5);
    float d = clamp(log2(max(luma(src.rgb), 1e-5) / ln), -1.5, 1.5);
    c *= exp2((uLDetail.x * 0.8 + max(uLDetail.y, -1.0) * 1.2) * d);
  }
  if (uLColor.z != 0.0) {
    float dark = min(c.r, min(c.g, c.b));
    if (uLColor.z > 0.0) {
      float t = max(1.0 - uLColor.z * 0.85 * dark / 0.95, 0.25);
      c = max((c - 0.95 * (1.0 - t)) / t, vec3(0.0));
    } else {
      c = mix(c, vec3(0.7), -uLColor.z * 0.45);
    }
  }
  L = max(luma(c), 1e-6);
  if (uLTone != vec4(0.0)) {
    float p = toP1(L);
    float ws = 1.0 - smoothstep(0.02, 0.62, p);
    float wh = smoothstep(0.38, 0.98, p);
    p += uLTone.y > 0.0 ? uLTone.y * 0.32 * ws * (1.0 - p) : uLTone.y * 0.45 * ws * p;
    p += uLTone.x < 0.0 ? uLTone.x * 0.42 * wh * p : uLTone.x * 0.3 * wh * (1.15 - p);
    p = p / max(1.0 - 0.28 * uLTone.z * smoothstep(0.25, 1.0, p), 0.05);
    p = p + 0.1 * uLTone.w * (1.0 - smoothstep(0.0, 0.55, p));
    c *= fromP1(max(p, 0.0)) / L;
  }
  vec3 pc = toP(c);
  if (uLContrast != 0.0) {
    float k = exp2(uLContrast * 0.85);
    pc = vec3(contrastCurve(pc.r, k), contrastCurve(pc.g, k), contrastCurve(pc.b, k));
  }
  if (uLColor.w != 0.0 || uLColor.x != 0.0) {
    vec3 hsv = rgb2hsv(clamp(pc, 0.0, 1.0));
    hsv.x = fract(hsv.x + uLColor.w * 0.5);
    hsv.y = clamp(hsv.y * (1.0 + uLColor.x), 0.0, 1.0);
    pc = hsv2rgb(hsv);
  }
  vec3 outc = fromP(pc);
  outColor = vec4(mix(src.rgb, outc, alpha), src.a);
}`;

/* ------------------------------------------------------------------------- */
/* P4: detail — noise reduction + sharpening                                 */
/* ------------------------------------------------------------------------- */
export const DETAIL_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D uImg;
uniform vec2 uTexel;
uniform vec3 uNr;      // luma, chroma, detail (0..1)
uniform vec4 uSharp;   // amount (0..1.5), radius(px at full res), detail, masking
uniform float uDetailScale; // working px per full-res px (<=1)
void main() {
  vec4 src = texture(uImg, vUv);
  vec3 p = toP(src.rgb);
  vec3 res = p;

  if (uNr.x > 0.0 || uNr.y > 0.0) {
    float sigR = mix(0.01, 0.12, uNr.x) * (1.0 - 0.6 * uNr.z);
    vec3 accL = vec3(0.0);
    float wL = 0.0;
    vec3 accC = vec3(0.0);
    float wC = 0.0;
    vec2 st = uTexel * max(1.0, uDetailScale * 1.5);
    for (int y = -2; y <= 2; y++) {
      for (int x = -2; x <= 2; x++) {
        vec2 o = vec2(float(x), float(y));
        vec3 n = toP(texture(uImg, vUv + o * st).rgb);
        float ds = dot(o, o);
        float dl = luma(n) - luma(p);
        float w = exp(-ds / 4.5 - dl * dl / (2.0 * sigR * sigR));
        accL += n * w;
        wL += w;
        vec3 nc = toP(texture(uImg, vUv + o * st * 2.0).rgb);
        float wc = exp(-ds / 6.0);
        accC += (nc - luma(nc)) * wc;
        wC += wc;
      }
    }
    vec3 nrL = accL / wL;
    float yl = mix(luma(p), luma(nrL), uNr.x);
    vec3 chroma = mix(p - luma(p), accC / wC, uNr.y);
    res = yl + chroma;
  }

  if (uSharp.x > 0.0) {
    vec2 st = uTexel * max(0.5, uSharp.y * uDetailScale);
    float c0 = luma(res);
    float blur = 0.0;
    float wsum = 0.0;
    float edge = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 o = vec2(float(x), float(y));
        float l = luma(toP(texture(uImg, vUv + o * st).rgb));
        float w = (x == 0 && y == 0) ? 4.0 : ((x == 0 || y == 0) ? 2.0 : 1.0);
        blur += l * w;
        wsum += w;
        edge += abs(l - luma(p));
      }
    }
    blur /= wsum;
    float d = c0 - blur;
    float lim = mix(0.02, 0.25, uSharp.z);
    d = clamp(d, -lim, lim);
    float m = smoothstep(uSharp.w * 0.25, uSharp.w * 0.25 + 0.05, edge / 8.0 * 4.0);
    if (uSharp.w <= 0.0) m = 1.0;
    res += d * uSharp.x * 1.6 * m;
  }
  outColor = vec4(fromP(res), src.a);
}`;

/* ------------------------------------------------------------------------- */
/* P5: effects + output transform                                            */
/* ------------------------------------------------------------------------- */
export const OUTPUT_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D uImg;
uniform vec4 uTile;
uniform vec2 uCropPx;     // full-resolution cropped size in pixels
uniform vec4 uVig;        // amount, midpoint, roundness, feather
uniform float uVigHi;
uniform vec3 uGrain;      // amount, size, roughness
uniform int uP3;
const mat3 SRGB_TO_P3 = mat3(
  0.8224621, 0.0331941, 0.0170827,
  0.1775380, 0.9668058, 0.0723974,
  0.0000000, 0.0000000, 0.9105199);
void main() {
  vec4 src = texture(uImg, vUv);
  vec3 c = src.rgb;
  vec2 q = uTile.xy + vUv * uTile.zw;

  if (uVig.x != 0.0) {
    vec2 d = (q - 0.5) * 2.0;
    float aspect = uCropPx.x / uCropPx.y;
    float rnd = uVig.z;
    vec2 e = d;
    if (rnd < 0.0) e.x *= mix(1.0, aspect, -rnd); else e.y /= mix(1.0, 1.0, rnd);
    float r = rnd > 0.0 ? mix(length(e), length(d * vec2(min(aspect, 1.0 / aspect) * 0.0 + 1.0)), rnd) : length(e);
    float mid = mix(0.25, 1.35, uVig.y);
    float fe = mix(0.05, 1.0, uVig.w);
    float v = smoothstep(mid - fe * 0.5, mid + fe * 0.5, r);
    if (uVig.x < 0.0) {
      float k = 1.0 + uVig.x * v * 0.85;
      float y = luma(c);
      float protect = smoothstep(0.6, 1.0, toP1(y)) * uVigHi;
      c *= mix(k, 1.0, protect);
    } else {
      c = mix(c, vec3(1.0), uVig.x * v * 0.75);
    }
  }

  if (uGrain.x > 0.0) {
    float sz = mix(0.6, 4.0, uGrain.y);
    vec2 gp = q * uCropPx / sz;
    vec2 cell = floor(gp);
    vec2 f = fract(gp);
    f = mix(f * f * (3.0 - 2.0 * f), f, uGrain.z);
    float n00 = hash12(cell);
    float n10 = hash12(cell + vec2(1.0, 0.0));
    float n01 = hash12(cell + vec2(0.0, 1.0));
    float n11 = hash12(cell + vec2(1.0, 1.0));
    float n = mix(mix(n00, n10, f.x), mix(n01, n11, f.x), f.y) - 0.5;
    float y = toP1(luma(c));
    float amt = uGrain.x * 0.22 * (0.4 + 0.6 * 4.0 * y * (1.0 - y));
    vec3 pc = toP(c) + n * amt;
    c = fromP(pc);
  }

  if (uP3 == 1) c = SRGB_TO_P3 * c;
  outColor = vec4(clamp(toSrgb(c), 0.0, 1.0), src.a);
}`;

/* ------------------------------------------------------------------------- */
/* Display — zoom/pan, before/after, clipping, mask overlay                  */
/* ------------------------------------------------------------------------- */
export const DISPLAY_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D uImg;
uniform sampler2D uBefore;
uniform sampler2D uHiRes;
uniform sampler2D uMask;
uniform vec2 uCanvas;    // canvas px
uniform vec4 uView;      // image rect in canvas px: x, y, w, h
uniform vec4 uHiRect;    // hi-res tile rect in image uv (x, y, w, h); w = 0 disables
uniform float uSplit;    // -1 off, else split x in canvas px (before on the left)
uniform int uBeforeMode; // 0 normal, 1 show before fully
uniform int uClip;
uniform int uMaskShow;
uniform vec3 uMaskColor;
uniform vec3 uBg;
void main() {
  vec2 px = vec2(vUv.x * uCanvas.x, (1.0 - vUv.y) * uCanvas.y);
  vec2 uv = (px - uView.xy) / uView.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) {
    outColor = vec4(uBg, 1.0);
    return;
  }
  bool before = uBeforeMode == 1 || (uSplit >= 0.0 && px.x < uSplit);
  vec4 c;
  if (before) {
    c = texture(uBefore, uv);
  } else {
    c = texture(uImg, uv);
    if (uHiRect.z > 0.0) {
      vec2 h = (uv - uHiRect.xy) / uHiRect.zw;
      if (h.x >= 0.0 && h.y >= 0.0 && h.x <= 1.0 && h.y <= 1.0) c = texture(uHiRes, h);
    }
  }
  vec3 rgb = c.rgb;
  if (c.a < 0.5) {
    vec2 chk = floor(px / 8.0);
    rgb = vec3(mod(chk.x + chk.y, 2.0) < 1.0 ? 0.2 : 0.26);
  }
  if (uClip == 1 && !before) {
    if (max(rgb.r, max(rgb.g, rgb.b)) >= 0.996) rgb = vec3(1.0, 0.15, 0.15);
    else if (min(rgb.r, min(rgb.g, rgb.b)) <= 0.004) rgb = vec3(0.1, 0.35, 1.0);
  }
  if (uMaskShow == 1 && !before) {
    float m = texture(uMask, uv).r;
    rgb = mix(rgb, uMaskColor, m * 0.55);
  }
  if (uSplit >= 0.0 && abs(px.x - uSplit) < 1.0) rgb = vec3(0.9);
  outColor = vec4(rgb, 1.0);
}`;

/** Copy / blit helper (used for "before" textures and thumbnails). */
export const COPY_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D uTex;
void main() { outColor = texture(uTex, vUv); }`;
