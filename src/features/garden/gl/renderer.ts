// Garden renderer interface (garden-gl): plants reach the screen
// through this small surface only, so the backend can change (today:
// WebGL2 geometry + shaders; a WebGPU backend could join later without
// touching the garden). The Canvas2D brush in draw.ts stays as the
// fallback when WebGL2 is unavailable — createGardenRenderer returns
// null then and the garden keeps its existing 2D path.
//
// WebGL2, not WebGPU: WebGL2 runs on every target browser while WebGPU
// is still uneven on iOS, so WebGPU would need a WebGL2 fallback
// anyway — two renderers to keep sharp. Geometry is tessellated once
// per plant shape (cached like the old bitmap cache) and batched into
// one draw call; per-plant state rides in a uniform buffer updated per
// frame. Breathing, gusts, flutter and growth reveal are vertex work;
// ink grain and dry-brush breaks are fragment work.
import {
  drawPlant,
  plantDisplayScale,
  type GardenGeom,
  type GardenLook,
  type GardenLookId,
  type GardenPalette,
  type PlantPlacement,
} from "../draw";
import type { Plant } from "../plants";
import { STRIDE, tessellatePlant, type Tessellation } from "./geometry";

export type ScenePlant = {
  placement: PlantPlacement;
  /** plant seed (sway phase + root hairs) */
  seed: number;
  /** only the Canvas2D fallback needs the Plant itself */
  plant?: Plant;
};

export type GardenFrame = {
  /** wall-clock ms for growth lookups (Canvas2D path) */
  now: number;
  /** motion clock ms for breathing/gusts (GL path); ignored when still */
  timeMs: number;
  /** false = reduced motion: still plants, no bend/flutter/gust */
  motion: boolean;
  /** sheet size in css px (gust extent) */
  sheetW: number;
  sheetH: number;
  /** visible band in canvas css px (scissor for clear+draw); absent = full canvas */
  viewTop?: number;
  viewBottom?: number;
  /** css ink token value (parsed to RGB for the GL backend) */
  ink: string;
  palette: GardenPalette;
  geom: GardenGeom;
  look: GardenLook;
  lookId: GardenLookId;
};

export interface GardenRenderer {
  readonly kind: "webgl2" | "canvas2d";
  /** size the drawing surface in device px (css * dpr, dpr supplied) */
  resize(cssW: number, cssH: number, dpr: number): void;
  render(plants: readonly ScenePlant[], frame: GardenFrame): void;
  destroy(): void;
  /** WebGL2 backends only: recover the drawing surface after a loss. */
  handleContextLost?(): void;
  handleContextRestored?(): void;
}

export const MAX_GL_PLANTS = 1024;

/**
 * Shader clock wrap (ms). uTimeMs is a float32 uniform: epoch ms
 * (~1.8e12) quantise to ~262 s steps there, which froze breathing
 * solid. Wrapping at 110 s (10 gust cycles of 11 s, so cycle parity
 * and the gust sweep survive) keeps full float precision; the wrap
 * lands at gust strength 0, so no visible jump.
 */
export const TIME_WRAP_MS = 110_000;

const VERTEX_SHADER = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aAttach;
layout(location = 2) in vec4 aMisc; // bendT, arc, across, along
layout(location = 3) in vec4 aPart; // order, alpha, kind, phase
layout(location = 4) in float aPlant;
uniform vec2 uCanvasPx;
uniform float uTimeMs;
uniform float uMotion;
uniform vec2 uSheetPx;
uniform float uDpr;
layout(std140) uniform Plants {
  vec4 uPA[${MAX_GL_PLANTS}]; // rootX, rootY, growth, open
  vec4 uPB[${MAX_GL_PLANTS}]; // phase, scaleFix, tilt, fullH
  vec4 uPC[${MAX_GL_PLANTS}]; // witherFade, witherDroop, 0, 0
};
out float vAlpha;
out float vAcross;
out float vKind;
out float vArc;
out float vPhase;
out vec2 vPx;
out vec2 vCss;
const float PI = 3.14159265;
float partProgress(float order, float growth) {
  if (growth >= 1.0) return 1.0;
  return clamp((growth - order * 0.72) / max(0.12, 1.0 - order * 0.72), 0.0, 1.0);
}
float gustStrength(vec2 rootPx) {
  if (uMotion < 0.5 || uTimeMs <= 0.0) return 0.0;
  float cycle = floor(uTimeMs / 11000.0);
  float local = uTimeMs - cycle * 11000.0;
  if (local > 2800.0) return 0.0;
  float p = local / 2800.0;
  float horiz = mod(cycle, 2.0) < 0.5 ? 1.0 : 0.0;
  float extent = mix(uSheetPx.y, uSheetPx.x, horiz);
  float front = -0.18 * extent + 1.36 * extent * p;
  float pos = mix(rootPx.y, rootPx.x, horiz);
  float sigma = 0.14 * extent + 30.0;
  float d = (pos - front) / sigma;
  return exp(-0.5 * d * d) * sin(PI * p);
}
float gustDir() {
  float cycle = floor(uTimeMs / 11000.0);
  if (mod(cycle, 2.0) < 0.5) return 1.0;
  return mod(floor(cycle / 2.0), 2.0) < 0.5 ? 1.0 : -1.0;
}
vec2 rot(vec2 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}
void main() {
  int pid = int(aPlant + 0.5);
  vec4 pa = uPA[pid];
  vec4 pb = uPB[pid];
  float growth = pa.z;
  float open = pa.w;
  float order = aPart.x;
  float kind = aPart.z;
  float phase = aPart.w;
  float bendT = aMisc.x;
  float arc = aMisc.y;
  float along = aMisc.w;
  // wither (garden-wither): fade runs for every doomed plant; the
  // droop eases in only for the capped set the scheduler promoted
  vec4 pc = uPC[pid];
  float wFade = pc.x;
  float wDroop = pc.y;
  float wE = wDroop * wDroop * (3.0 - 2.0 * wDroop);
  float lp = partProgress(order, growth);
  vec2 pos = aPos;
  vec2 attach = aAttach;
  float alphaMul = 1.0;
  if (kind < 0.5) {
    // stem: reveal along the arc as growth advances
    float stemLp = growth >= 1.0 ? 1.0 : clamp(growth * 1.35 - order * 0.25, 0.0, 1.0);
    alphaMul = 1.0 - smoothstep(stemLp - 0.015, stemLp + 0.015, arc);
    if (stemLp <= 0.0) alphaMul = 0.0;
  } else if (kind < 3.5) {
    // leaf fill / rib / edge: unfurl from the base, flutter while grown
    float e = 1.0 - (1.0 - lp) * (1.0 - lp);
    pos = attach + (pos - attach) * max(e, 0.0001);
    if (kind < 1.5) {
      alphaMul = 0.45 + 0.55 * e;
    } else if (kind < 2.5) {
      alphaMul = (e > 0.3 ? 1.0 : 0.0) * (0.4 + 0.6 * e);
    } else {
      alphaMul = (e > 0.45 ? 1.0 : 0.0) * e;
    }
    float fl = 0.09 * along * uMotion * (1.0 - wE) * smoothstep(0.3, 1.0, lp)
      * sin(uTimeMs * 0.0017 + phase * 39.0 + pb.x * 3.0);
    pos = attach + rot(pos - attach, fl);
    if (lp <= 0.01) alphaMul = 0.0;
  } else if (kind < 4.5) {
    // petal: grows out of its centre as the flower opens
    float s = lp * (0.5 + 0.55 * open) / 1.05;
    pos = attach + (pos - attach) * max(s, 0.0001);
    alphaMul = (0.5 + 0.4 * open) * lp / 0.9;
    if (open < 0.45 || lp <= 0.01) alphaMul = 0.0;
    float fl = 0.05 * along * uMotion * sin(uTimeMs * 0.0019 + phase * 31.0 + pb.x * 2.0);
    pos = attach + rot(pos - attach, fl);
  } else if (kind < 5.5) {
    float s = lp * (0.5 + 0.55 * open) / 1.05;
    pos = attach + (pos - attach) * max(s, 0.0001);
    alphaMul = open * lp;
    if (open < 0.45 || lp <= 0.01) alphaMul = 0.0;
  } else if (kind < 6.5) {
    // bud: closed flower head before opening
    float arrived = growth >= 1.0 ? 1.0 : clamp((growth - 0.52) / 0.22, 0.0, 1.0);
    pos = attach + (pos - attach) * max(lp, 0.0001);
    alphaMul = (0.4 + 0.6 * lp) * arrived;
    if (open >= 0.62 || lp <= 0.01) alphaMul = 0.0;
  } else if (kind < 7.5) {
    alphaMul = 0.4 + 0.6 * lp;
    if (lp <= 0.01) alphaMul = 0.0;
  } else if (kind < 9.5) {
    alphaMul = (0.35 + 0.5 * lp) / 0.85;
    if (kind > 8.5 && open < 0.45) alphaMul = 0.0;
    if (lp <= 0.01) alphaMul = 0.0;
  } else if (kind < 10.5) {
    alphaMul = smoothstep(0.85, 1.0, growth);
  } else {
    alphaMul = clamp(growth * 1.4, 0.0, 1.0);
  }
  // wither leaf curl: leaves draw in toward their stem and slip a
  // short way down as the droop deepens (pre-scale local space)
  if (wE > 0.001 && kind > 0.5 && kind < 3.5) {
    pos = attach + (pos - attach) * (1.0 - 0.45 * wE);
    pos.y -= wE * wE * along * 0.18;
  }
  // plant scale (bucket fix + growth overshoot), then tilt about the root
  pos *= pb.y;
  attach *= pb.y;
  pos = rot(pos, -pb.z);
  // wither droop: bend the whole plant over about its root, more
  // toward the tip (bendT^2 along the arc) — never a reverse rewind
  if (wE > 0.001) {
    float wdir = fract(pb.x * 7.13) < 0.5 ? 1.0 : -1.0;
    float wshape = bendT * bendT;
    pos = rot(pos, wdir * wE * 1.85 * wshape);
  }
  // breathing bend: progressive along the arc, slow per-plant period
  float shape = bendT * bendT;
  float period = 4.0 + 3.0 * fract(pb.x * 0.15915);
  float w = 6.28318 / period;
  float breathe = sin(uTimeMs * 0.001 * w + pb.x)
    + 0.35 * sin(uTimeMs * 0.001 * w * 2.63 + pb.x * 1.7 + 1.3);
  float bendAmp = 0.035 * pb.w * clamp(growth * 1.4, 0.0, 1.0) * uMotion * (1.0 - wFade);
  float bendX = bendAmp * shape * breathe * 0.74;
  bendX += gustStrength(pa.xy) * pb.w * 0.16 * gustDir() * shape * uMotion * (1.0 - wFade);
  vec2 worldPx = pa.xy + vec2(pos.x + bendX, -pos.y);
  // wither fade mirrors witherAlphaOf in draw.ts
  vAlpha = aPart.y * alphaMul * (1.0 - smoothstep(0.3, 1.0, wFade));
  vAcross = aMisc.z;
  vKind = kind;
  vArc = arc;
  vPhase = phase;
  vPx = worldPx * uDpr;
  vCss = worldPx;
  gl_Position = vec4(
    (worldPx.x / uCanvasPx.x) * 2.0 - 1.0,
    1.0 - (worldPx.y / uCanvasPx.y) * 2.0,
    0.0, 1.0);
}
`;

const FRAGMENT_SHADER = /* glsl */ `#version 300 es
precision highp float;
in float vAlpha;
in float vAcross;
in float vKind;
in float vArc;
in float vPhase;
in vec2 vPx;
in vec2 vCss;
uniform vec3 uInk;
uniform float uDry;
// glyph-row legibility (garden-gl): cap ink inside glyph rows of
// the text column (css px); mirrors glyphRowWeight in draw.ts
uniform float uRowCap;
uniform vec4 uTextBox; // left, right, top, bottom (css px)
uniform float uTextLh;
out vec4 outColor;
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
void main() {
  float a = vAlpha;
  if (a <= 0.001) discard;
  float w = max(fwidth(vAcross), 1e-4);
  // analytic coverage: (1 - |across|) / fwidth is the px distance to
  // the shape edge; +0.5 like a rasteriser's pixel-centre coverage, so
  // hairline stems keep a dark core instead of a triangular ramp
  float cover = clamp((1.0 - abs(vAcross)) / w + 0.5, 0.0, 1.0);
  a *= cover;
  // ink grain: a whisper of per-pixel variation, like pigment in paper
  a *= 0.94 + 0.06 * hash(floor(vPx * 0.75));
  // dry-brush breaks near stem tips (look dryness, garden-look)
  if (vKind < 0.5 && uDry > 0.0 && vArc > 0.55) {
    float dry = 0.5 * uDry * ((vArc - 0.55) / 0.45);
    float segId = floor(vArc * 46.0);
    float h = hash(vec2(segId + vPhase * 913.0, segId * 1.31 + vPhase * 91.0));
    if (h < dry * 0.3) discard;
    a *= 1.0 - dry * 0.45 * h;
  }
  if (uRowCap > 0.001 && uTextLh > 0.5 && a > uRowCap) {
    float colW = smoothstep(uTextBox.x - 6.0, uTextBox.x + 6.0, vCss.x)
      * (1.0 - smoothstep(uTextBox.y - 6.0, uTextBox.y + 6.0, vCss.x));
    float yGate = smoothstep(uTextBox.z - 2.0, uTextBox.z + 4.0, vCss.y)
      * (1.0 - smoothstep(uTextBox.w - 4.0, uTextBox.w + 4.0, vCss.y));
    float phase = fract((vCss.y - uTextBox.z) / uTextLh);
    float band = smoothstep(0.06, 0.20, phase) * (1.0 - smoothstep(0.76, 0.92, phase));
    float wgt = colW * yGate * band;
    a = mix(a, uRowCap, wgt);
  }
  outColor = vec4(uInk, a);
}
`;

const FINAL_STRIDE = STRIDE + 1;

let grownIds = new WeakMap<object, number>();
let grownIdSeq = 1;
function grownId(grown: object): number {
  const hit = grownIds.get(grown);
  if (hit !== undefined) return hit;
  const id = grownIdSeq;
  grownIdSeq += 1;
  grownIds.set(grown, id);
  return id;
}
/** Test hook: forget cached geometry identities between suites. */
export function resetGeometryCacheForTests(): void {
  grownIds = new WeakMap();
  grownIdSeq = 1;
  geometryCache.clear();
}

type CacheEntry = Tessellation & { bucketUnitPx: number };
const geometryCache = new Map<string, CacheEntry>();

function cacheFor(
  plant: ScenePlant,
  frame: GardenFrame,
  unitBucketPx: number,
  key: string,
): CacheEntry {
  const hit = geometryCache.get(key);
  if (hit) return hit;
  const p = plant.placement;
  const entry: CacheEntry = {
    ...tessellatePlant({
      grown: p.grown,
      unitPx: unitBucketPx,
      squashX: p.squashX,
      stretchY: p.stretchY,
      fadeTop: p.fadeTop,
      inkScale: p.inkScale,
      look: frame.look,
      roots: p.atFoot ? { seed: plant.seed, rootLen: p.rootLen, unit: p.unit } : null,
    }),
    bucketUnitPx: unitBucketPx,
  };
  if (geometryCache.size > 520) {
    let evict = 100;
    for (const k of geometryCache.keys()) {
      if (evict <= 0) break;
      geometryCache.delete(k);
      evict -= 1;
    }
  }
  geometryCache.set(key, entry);
  return entry;
}

/**
 * Tessellation size bucket (css px quantum). Coarse on purpose: the
 * shader rescales by unitPx/bucket exactly, and maturation drifts
 * unitPx ~16% over a minute — fine buckets rebuilt every plant's
 * geometry (and re-uploaded every buffer) every few seconds.
 */
export const UNIT_BUCKET_PX = 12;

export function unitBucketFor(unitPx: number): number {
  return Math.max(UNIT_BUCKET_PX, Math.round(unitPx / UNIT_BUCKET_PX) * UNIT_BUCKET_PX);
}

function plantKey(plant: ScenePlant, frame: GardenFrame, unitBucketPx: number): string {
  const p = plant.placement;
  const unitBucket = unitBucketPx;
  const squashBucket = Math.round(p.squashX * 20);
  const stretchBucket = Math.round(p.stretchY * 20);
  const fadeBucket = Math.round(p.fadeTop * 20);
  const inkBucket = Math.round(p.inkScale * 20);
  const rootBucket = p.atFoot ? Math.round(p.rootLen / 4) : -1;
  return `${grownId(p.grown)}|${unitBucket}|${squashBucket}|${stretchBucket}|${fadeBucket}|${inkBucket}|${frame.lookId}|r${rootBucket}`;
}

/** Parse a css colour token to sRGB 0..1 via a scratch 2D canvas. */
export function parseCssColor(css: string): [number, number, number] {
  try {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (ctx === null) throw new Error("no 2d");
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0] as number, d[1] as number, d[2] as number].map((v) => v / 255) as [
      number,
      number,
      number,
    ];
  } catch {
    return [0, 0, 0];
  }
}

class WebGlGardenRenderer implements GardenRenderer {
  readonly kind = "webgl2" as const;
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private ubo: WebGLBuffer | null = null;
  private indexCount = 0;
  private builtSignature: string | null = null;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private inkCss = "";
  private inkRgb: [number, number, number] = [0, 0, 0];
  private preserve: boolean;
  /** set by context-loss handling; render() becomes a no-op until restored */
  lost = false;

  constructor(canvas: HTMLCanvasElement, preserveDrawingBuffer: boolean) {
    this.canvas = canvas;
    this.preserve = preserveDrawingBuffer;
    this.init();
  }

  /** True when the GL context and program came up cleanly. */
  get valid(): boolean {
    return this.gl !== null && this.program !== null;
  }

  private init(): boolean {
    const gl = this.canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: this.preserve,
      powerPreference: "high-performance",
    }) as WebGL2RenderingContext | null;
    if (gl === null) {
      this.gl = null;
      return false;
    }
    this.gl = gl;
    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (sh === null) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        // eslint-disable-next-line no-console
        console.warn(`[garden-gl] shader compile failed: ${gl.getShaderInfoLog(sh)}`);
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (vs === null || fs === null) {
      this.gl = null;
      return false;
    }
    const program = gl.createProgram();
    if (program === null) {
      this.gl = null;
      return false;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      // eslint-disable-next-line no-console
      console.warn(`[garden-gl] program link failed: ${gl.getProgramInfoLog(program)}`);
      this.gl = null;
      return false;
    }
    this.program = program;
    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    this.ibo = gl.createBuffer();
    this.ubo = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    const loc = (idx: number, size: number, offset: number): void => {
      gl.enableVertexAttribArray(idx);
      gl.vertexAttribPointer(idx, size, gl.FLOAT, false, FINAL_STRIDE * 4, offset * 4);
    };
    loc(0, 2, 0);
    loc(1, 2, 2);
    loc(2, 4, 4);
    loc(3, 4, 8);
    loc(4, 1, STRIDE);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    // per-plant uniforms: two vec4 arrays in one block
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo);
    gl.bufferData(gl.UNIFORM_BUFFER, MAX_GL_PLANTS * 48, gl.DYNAMIC_DRAW);
    const blockIndex = gl.getUniformBlockIndex(program, "Plants");
    if (blockIndex >= 0) gl.uniformBlockBinding(program, blockIndex, 0);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo);
    gl.enable(gl.BLEND);
    // Separate alpha blend: with a single SRC_ALPHA factor the alpha
    // channel itself gets squared (a*a), and faint ink (leaves, washes)
    // composited over paper nearly vanishes. ONE for the alpha source
    // keeps source-over alpha while rgb stays premultiplied-correct.
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );
    this.builtSignature = null;
    this.lost = false;
    return true;
  }

  /** Drop GL objects after context loss and rebuild on restore. */
  handleContextLost(): void {
    this.lost = true;
  }

  handleContextRestored(): void {
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.ibo = null;
    this.ubo = null;
    this.builtSignature = null;
    this.init();
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (this.gl !== null) {
      this.gl.viewport(0, 0, w, h);
    }
  }

  private rebuild(plants: readonly ScenePlant[], frame: GardenFrame): void {
    const gl = this.gl;
    if (gl === null || this.vbo === null || this.ibo === null) return;
    const capped = plants.slice(0, MAX_GL_PLANTS);
    let vertCount = 0;
    let indexCount = 0;
    const entries: CacheEntry[] = [];
    for (const plant of capped) {
      const unitBucketPx = unitBucketFor(plant.placement.unitPx);
      const entry = cacheFor(plant, frame, unitBucketPx, plantKey(plant, frame, unitBucketPx));
      entries.push(entry);
      vertCount += entry.vertices.length / STRIDE;
      indexCount += entry.indices.length;
    }
    const verts = new Float32Array(vertCount * FINAL_STRIDE);
    const indices = new Uint32Array(indexCount);
    let vo = 0;
    let io = 0;
    entries.forEach((entry, pi) => {
      const src = entry.vertices;
      for (let i = 0; i < src.length; i += STRIDE) {
        for (let k = 0; k < STRIDE; k += 1) {
          verts[vo * FINAL_STRIDE + k] = src[i + k] as number;
        }
        verts[vo * FINAL_STRIDE + STRIDE] = pi;
        vo += 1;
      }
      for (let i = 0; i < entry.indices.length; i += 1) {
        indices[io] = (entry.indices[i] as number) + vo - entry.vertices.length / STRIDE;
        io += 1;
      }
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.indexCount = indexCount;
    this.builtPlants = capped.map((plant, i) => ({
      plant,
      bucketUnitPx: entries[i]?.bucketUnitPx ?? plant.placement.unitPx,
    }));
  }

  private builtPlants: Array<{ plant: ScenePlant; bucketUnitPx: number }> = [];

  render(plants: readonly ScenePlant[], frame: GardenFrame): void {
    const gl = this.gl;
    if (gl === null || this.program === null || this.lost) return;
    if (frame.ink !== this.inkCss) {
      this.inkCss = frame.ink;
      this.inkRgb = parseCssColor(frame.ink);
    }
    const capped = plants.slice(0, MAX_GL_PLANTS);
    const signature = capped
      .map((plant) => {
        const unitBucketPx = unitBucketFor(plant.placement.unitPx);
        return plantKey(plant, frame, unitBucketPx);
      })
      .join(";");
    if (signature !== this.builtSignature) {
      this.rebuild(capped, frame);
      this.builtSignature = signature;
    }
    // Visible-band scissor (garden-gl perf): the sheet canvas can be
    // thousands of px tall; clearing and rasterising only the band
    // in view keeps software-GL fill off the frame budget.
    const banded = frame.viewTop !== undefined && frame.viewBottom !== undefined;
    if (banded) {
      const top = Math.max(0, Math.min(this.cssH, frame.viewTop as number));
      const bot = Math.max(top, Math.min(this.cssH, frame.viewBottom as number));
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(
        0,
        Math.round((this.cssH - bot) * this.dpr),
        Math.max(1, Math.round(this.cssW * this.dpr)),
        Math.max(1, Math.round((bot - top) * this.dpr)),
      );
    }
    if (this.indexCount === 0) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (banded) gl.disable(gl.SCISSOR_TEST);
      return;
    }
    // per-plant uniforms for this frame (roots, growth, opening, scale, wither)
    const uboData = new Float32Array(MAX_GL_PLANTS * 12);
    capped.forEach((plant, i) => {
      const p = plant.placement;
      const bucket = this.builtPlants[i]?.bucketUnitPx ?? p.unitPx;
      const displayScale = plant.plant ? plantDisplayScale(plant.plant, frame.now) : 1;
      const a = i * 4;
      const bIdx = MAX_GL_PLANTS * 4 + i * 4;
      const cIdx = MAX_GL_PLANTS * 8 + i * 4;
      uboData[a] = p.x;
      uboData[a + 1] = p.y;
      uboData[a + 2] = p.growth;
      uboData[a + 3] = p.open;
      uboData[bIdx] = (plant.seed % 628) / 100;
      uboData[bIdx + 1] = (p.unitPx * displayScale) / Math.max(1, bucket);
      uboData[bIdx + 2] = p.tilt;
      uboData[bIdx + 3] = p.fullH * displayScale;
      uboData[cIdx] = p.witherFade;
      uboData[cIdx + 1] = p.witherDroop;
      uboData[cIdx + 2] = 0;
      uboData[cIdx + 3] = 0;
    });
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, uboData);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    const uniform1f = (name: string, v: number): void => {
      const loc = gl.getUniformLocation(this.program as WebGLProgram, name);
      if (loc !== null) gl.uniform1f(loc, v);
    };
    const uniform2f = (name: string, x: number, y: number): void => {
      const loc = gl.getUniformLocation(this.program as WebGLProgram, name);
      if (loc !== null) gl.uniform2f(loc, x, y);
    };
    uniform2f("uCanvasPx", Math.max(1, this.cssW), Math.max(1, this.cssH));
    uniform1f("uTimeMs", frame.motion ? frame.timeMs % TIME_WRAP_MS : 0);
    uniform1f("uMotion", frame.motion ? 1 : 0);
    uniform2f("uSheetPx", Math.max(1, frame.sheetW), Math.max(1, frame.sheetH));
    uniform1f("uDpr", this.dpr);
    uniform1f("uDry", frame.look.dryness);
    // glyph-row cap (garden-gl): frame geometry text box in canvas
    // css px (live sheet unit is 1; exports build geom in output px)
    uniform1f("uRowCap", frame.geom.rowCap ?? 0);
    uniform1f("uTextLh", frame.geom.lh);
    {
      const loc4 = gl.getUniformLocation(this.program, "uTextBox");
      if (loc4 !== null) {
        gl.uniform4f(
          loc4,
          frame.geom.textLeft,
          frame.geom.textRight,
          frame.geom.textTop,
          frame.geom.textBottom ?? frame.sheetH,
        );
      }
    }
    const inkLoc = gl.getUniformLocation(this.program, "uInk");
    if (inkLoc !== null) gl.uniform3f(inkLoc, this.inkRgb[0], this.inkRgb[1], this.inkRgb[2]);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
    if (banded) gl.disable(gl.SCISSOR_TEST);
  }

  destroy(): void {
    const gl = this.gl;
    if (gl !== null) {
      if (this.program) gl.deleteProgram(this.program);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.ibo) gl.deleteBuffer(this.ibo);
      if (this.ubo) gl.deleteBuffer(this.ubo);
    }
    this.program = null;
    this.gl = null;
  }
}

class Canvas2dGardenRenderer implements GardenRenderer {
  readonly kind = "canvas2d" as const;
  private canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }
  resize(cssW: number, cssH: number, dpr: number): void {
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }
  render(plants: readonly ScenePlant[], frame: GardenFrame): void {
    const ctx = this.canvas.getContext("2d");
    if (ctx === null) return;
    for (const scene of plants) {
      if (scene.plant === undefined) continue;
      drawPlant(ctx, frame.palette, scene.plant, frame.geom, frame.now, false, frame.lookId);
    }
  }
  destroy(): void {
    /* the 2D brush owns no GL objects */
  }
}

/**
 * Prove this browser can compile+link the garden program, on a
 * throwaway canvas. A canvas's context mode is locked by its first
 * getContext call, so the visible canvas must never be claimed by a
 * WebGL2 context that then fails — its 2D fallback would get null.
 */
function probeWebGl2(): boolean {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2", { antialias: false }) as WebGL2RenderingContext | null;
    if (gl === null) return false;
    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (sh === null) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        // eslint-disable-next-line no-console
        console.warn(`[garden-gl] shader compile failed: ${gl.getShaderInfoLog(sh)}`);
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    let ok = false;
    if (vs !== null && fs !== null) {
      const program = gl.createProgram();
      if (program !== null) {
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        ok = gl.getProgramParameter(program, gl.LINK_STATUS) === true;
        if (!ok) {
          // eslint-disable-next-line no-console
          console.warn(`[garden-gl] program link failed: ${gl.getProgramInfoLog(program)}`);
        }
        gl.deleteProgram(program);
      }
    }
    const ext = gl.getExtension("WEBGL_lose_context");
    ext?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Create the garden renderer for a canvas: WebGL2 when available, the
 * Canvas2D brush otherwise. `?gl=off` forces the fallback (comparison
 * shots and very old browsers).
 */
export function createGardenRenderer(
  canvas: HTMLCanvasElement,
  opts?: { preserveDrawingBuffer?: boolean },
): GardenRenderer {
  const forcedOff =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("gl") === "off";
  if (!forcedOff && typeof WebGL2RenderingContext !== "undefined" && probeWebGl2()) {
    try {
      const renderer = new WebGlGardenRenderer(canvas, opts?.preserveDrawingBuffer === true);
      if (renderer.valid) {
        return renderer;
      }
      renderer.destroy();
    } catch {
      /* fall through to the 2D brush */
    }
  }
  return new Canvas2dGardenRenderer(canvas);
}

