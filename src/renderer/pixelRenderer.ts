import { noteError } from '../core/diagnostics';
import * as THREE from 'three';
import { GlContextWatch, GraphicsInitError } from '../game/fatal';
import { FX_PARAMS, defaultFxFor, fxRuntime, loadFx, type FxLevel } from './fx';
import { DEFAULT_TARGET_H, DESIGN_VIEW_UNITS, framingForWidth, pickViewport, viewHalfExtent } from './viewport';

/** URL 값을 범위 안으로 (잘못된 ?h=·?view= 로 렌더 크기가 0·무한이 되지 않게) */
const urlNum = (key: string, def: number, lo: number, hi: number) => {
  const n = Number(new URLSearchParams(location.search).get(key));
  return Number.isFinite(n) && n !== 0 ? Math.min(hi, Math.max(lo, n)) : def;
};
/** 목표 내부 세로 해상도. 창 크기에 맞춰 정수 배율을 고르고 가로는 창을 채움 */
export const TARGET_H = urlNum('h', DEFAULT_TARGET_H, 180, 2160);
/** 창 크기 변경이 멈춘 뒤 화면을 다시 맞추기까지 기다리는 시간(ms) */
const RESIZE_SETTLE_MS = 100;
/** 화면 세로에 보이는 월드 범위(유닛). ?view= 로 비교 가능. PPU 는 이것과 내부 세로에서 정해짐 (renderer/viewport.ts) */
export const VIEW_UNITS = urlNum('view', DESIGN_VIEW_UNITS, 4, 40);
/** 세로 화면에서 가로로 최소 담을 월드 유닛 수 (폰 세로에서 주변 NPC·소품이 잘리지 않게 약 15유닛) */
const PORTRAIT_FIT_UNITS = 15;
/**
 * 세로 화면의 놀이(컷신 밖) 가로 폭 (유닛). 15 유닛을 담으면 세로로 32 유닛이 보여 주인공이 화면 높이의 5.5% 로 작고
 * 지도 밖 빈 땅이 화면 절반을 채웠다 → 놀이 중에는 8 유닛으로 붙여 주인공이 화면 높이의 약 10% 가 되게 한다 (컷신은 15 그대로)
 */
export const PORTRAIT_PLAY_FIT_UNITS = 8;
/** 컷신 ↔ 놀이 사이 세로 화각이 옮겨 가는 빠르기 (1/초, 지수 감쇠) */
const PORTRAIT_FIT_RATE = 3;
/**
 * 세로 화면에서 플레이어를 화면 위에서 이 비율 높이에 둔다. 세로 화면은 가로 15유닛을 담느라 세로로 30유닛 넘게 보여서
 * 0.42 로 올려 두면 아래 절반이 빈 땅이었다 → 가운데 가까이 내려 주인공 뒤(북쪽) 건물·소품을 더 담고, 아래 조작 단추·대화창 몫은 남긴다
 */
export const PORTRAIT_FOCUS_FROM_TOP = 0.47;
/** 가로 화면의 평소 초점 높이 (화면 가운데) */
export const LANDSCAPE_FOCUS_FROM_TOP = 0.5;
/**
 * 화면 아래를 위젯(kit)이 덮을 때: 남은 위쪽 영역의 이 비율 높이에 주인공을 둔다 (0.56 → 아래 30% 를 덮으면 화면 위 39% 자리).
 * docs/BOOK1_PLAN.md §9.1-3 위젯 예약 구역
 */
export const RESERVE_FOCUS_IN_FREE = 0.56;
/** 초점 높이가 위젯 예약 구역을 따라 움직이는 빠르기 (1/초, 지수 감쇠) */
export const RESERVE_FOCUS_RATE = 5;
/** 위젯이 덮는 비율 상한 (그 이상 덮어도 주인공을 화면 밖으로 밀지 않는다) */
const RESERVE_MAX = 0.55;

/** 덮인 아래 비율(reserve) → 주인공을 둘 화면 위에서의 비율. reserve 0 이면 base 그대로 (순수 함수, 테스트용) */
export function reservedFocusFromTop(base: number, reserve: number): number {
  const r = Math.min(RESERVE_MAX, Math.max(0, reserve));
  return r <= 0 ? base : Math.min(base, (1 - r) * RESERVE_FOCUS_IN_FREE);
}
/** 평소 카메라 기울기 (도). 컷신에서만 setTilt로 낮춰 하늘·원경을 보여줌 */
export const BASE_TILT = 50;
/** 카메라 가까운·먼 면. 윤곽선 깊이 문턱이 이 범위를 쓴다 */
const CAMERA_NEAR = 0.1;
const CAMERA_FAR = 260;

/** 색 보정 파라미터 (낮밤/날씨가 매 프레임 채움) */
export interface Grade {
  tint: THREE.Color;
  /** 어두운 영역에 더해지는 색 (밤의 푸른 그림자) */
  lift: THREE.Color;
  saturation: number;
  contrast: number;
  brightness: number;
  vignette: number;
}

const GRADE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec3 uTint;
uniform vec3 uLift;
uniform float uSat;
uniform float uContrast;
uniform float uBright;
uniform float uVignette;
uniform vec2 uRes;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uTilt;
uniform float uFocus;
uniform sampler2D tDepth;
uniform float uOutline;
uniform float uDepthStep;
uniform float uNight;
uniform float uSepia;
uniform vec3 uSepiaCol;
uniform float uEdgeFade;
uniform vec3 uEdgeCol;
uniform float uGrain;
uniform float uGrainSeed;
uniform float uHaze;
uniform vec3 uHazeCol;
uniform vec4 uHazeDepth;
uniform vec4 uHazeView;
uniform vec4 uHazeWY;
uniform vec3 uHazeH;
uniform vec3 uQuant;
varying vec2 vUv;
// 4×4 순서 디더 행렬 (0~1). 배열 없이 GLSL ES 1.0 에서 계산
float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
void main() {
  vec4 src = texture2D(tScene, vUv);
  // 윤곽선: 이웃보다 깊이가 크게 더 먼 픽셀(= 물체 바로 바깥)만 어둡게. 직교 카메라라 깊이가 선형
  if (uOutline > 0.0) {
    vec2 ot = 1.0 / uRes;
    float d0 = texture2D(tDepth, vUv).r;
    float near = max(max(d0 - texture2D(tDepth, vUv + vec2(ot.x, 0.0)).r, d0 - texture2D(tDepth, vUv - vec2(ot.x, 0.0)).r),
                     max(d0 - texture2D(tDepth, vUv + vec2(0.0, ot.y)).r, d0 - texture2D(tDepth, vUv - vec2(0.0, ot.y)).r));
    src.rgb *= 1.0 - uOutline * step(uDepthStep, near) * step(d0, 0.9999);
  }
  // 틸트 시프트: 초점 띠(화면 세로 uFocus 근처) 밖은 정수 텍셀 간격으로 흐림 → 픽셀 격자가 깨지지 않음
  float away = smoothstep(0.22, 0.65, abs(vUv.y - uFocus)) * uTilt;
  float rad = floor(away * 2.5 + 0.5);
  if (rad > 0.5) {
    vec2 o = rad / uRes;
    vec2 d = o * 0.7071;
    vec4 acc = src * 2.0;
    acc += texture2D(tScene, vUv + vec2(o.x, 0.0)) + texture2D(tScene, vUv - vec2(o.x, 0.0));
    acc += texture2D(tScene, vUv + vec2(0.0, o.y)) + texture2D(tScene, vUv - vec2(0.0, o.y));
    acc += texture2D(tScene, vUv + d) + texture2D(tScene, vUv - d);
    acc += texture2D(tScene, vUv + vec2(d.x, -d.y)) + texture2D(tScene, vUv + vec2(-d.x, d.y));
    src = acc / 10.0;
  }
  // 대기 원근: 초점(주인공)보다 먼 곳일수록, 낮게 깔린 곳일수록 하늘색으로 옅어진다 — 원경 지구라트·능선이 뒤로 물러난다.
  // 직교 카메라라 깊이가 선형 → 뷰 깊이·월드 높이를 바로 복원한다 (하늘 = 깊이 1 은 이미 하늘색이라 건너뜀)
  if (uHaze > 0.0) {
    float hd = texture2D(tDepth, vUv).r;
    if (hd < 0.9999) {
      float vd = uHazeDepth.x + hd * uHazeDepth.y;
      float f = smoothstep(uHazeDepth.z, uHazeDepth.w, vd - uHazeH.z);
      float wy = uHazeWY.x + uHazeWY.y * mix(uHazeView.x, uHazeView.y, vUv.x) + uHazeWY.z * mix(uHazeView.z, uHazeView.w, vUv.y) + uHazeWY.w * vd;
      f *= mix(1.0, exp(-max(0.0, wy) / uHazeH.x), uHazeH.y);
      src.rgb = mix(src.rgb, uHazeCol, f * uHaze);
    }
  }
  if (uBloom > 0.0) src.rgb += texture2D(tBloom, vUv).rgb * uBloom;
  // HDR 하이라이트만 부드럽게 압축. 채널별 클리핑으로 창빛·밝은 돌의 색이 사라지지 않게.
  float peak = max(src.r, max(src.g, src.b));
  if (peak > 0.8) src.rgb *= (0.8 + 0.2 * (1.0 - exp(-(peak - 0.8) / 0.2))) / peak;
  // 감마 공간에서 보정해야 톤이 직관적으로 움직임
  vec3 c = linearToOutputTexel(src).rgb;
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  // 밤: 달빛만 받는 바탕은 어둡고 푸르게 누르고, 등불·횃불·화로에 비친 밝은 곳(따뜻하고 밝음)과 불꽃은 그대로 둔다.
  // 우르의 흙벽돌처럼 바탕색 자체가 붉은 곳은 어두우면 보호하지 않는다 (붉은 바탕을 보호하면 밤이 흐린 낮처럼 보였다)
  if (uNight > 0.0) {
    float litK = max(smoothstep(0.55, 0.9, lum), smoothstep(0.08, 0.24, c.r - c.b) * smoothstep(0.2, 0.42, lum));
    vec3 moon = mix(vec3(lum), c, 0.35) * vec3(0.48, 0.62, 1.0) * 0.74 + vec3(0.006, 0.012, 0.034);
    c = mix(c, moon, uNight * (1.0 - litK));
    c = mix(c, c * vec3(1.12, 1.0, 0.86), uNight * litK * 0.6); // 불빛은 조금 더 따뜻하게
    lum = dot(c, vec3(0.299, 0.587, 0.114));
  }
  c = mix(vec3(lum), c, uSat);
  c = (c - 0.5) * uContrast + 0.5 + uBright;
  // 밝은 픽셀(불꽃·창문)과 붉은빛이 강한 픽셀(등불에 비친 곳)은 밤 틴트에서 보호 → 따뜻한 빛이 살아남음
  float keep = max(smoothstep(0.55, 0.95, lum), smoothstep(0.08, 0.3, c.r - c.b));
  c = mix(c * uTint, c, keep);
  // 전설층 세피아: 밝기만 남겨 황토빛으로 (불꽃의 밝기는 남는다)
  if (uSepia > 0.0) {
    float sl = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(c, clamp(sl * uSepiaCol + vec3(0.02, 0.01, 0.0), 0.0, 1.0), uSepia);
    keep *= 1.0 - uSepia;
  }
  c += uLift * (1.0 - smoothstep(0.0, 0.7, lum)) * (1.0 - keep) * (1.0 - 0.75 * uNight); // 밤에는 검정을 들뜨게 하지 않는다
  // 픽셀 단위로 계단진 비네트
  vec2 p = (floor(vUv * uRes) + 0.5) / uRes - 0.5;
  p.x *= uRes.x / uRes.y;
  float pl = length(p);
  float v = smoothstep(0.45, 1.05, pl);
  c *= 1.0 - v * uVignette;
  // 기억층: 가장자리가 바랜다 (어두워지는 대신 빛바랜 회청색으로 — 밤 장면에서는 그만큼 어둡게)
  if (uEdgeFade > 0.0) {
    float e = smoothstep(0.32, 0.95, pl) * uEdgeFade;
    float el = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(c, vec3(el) * 0.72 + uEdgeCol * (0.03 + 0.55 * el) * (1.0 - 0.5 * uNight), e);
  }
  // 필름 결 (전설·기억층): 픽셀 격자 단위 해시. 시드는 QA 시계 고정 중에는 멈춘다
  if (uGrain > 0.0) {
    vec2 gp = floor(vUv * uRes) + uGrainSeed;
    float gn = fract(sin(dot(gp, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    c += gn * uGrain;
  }
  // 팔레트 양자화 + 4×4 순서 디더: 채널마다 uQuant.y 단계로 줄이고, 단계 사이는 픽셀 격자 무늬로 섞는다 (그라데이션이 픽셀 아트처럼)
  if (uQuant.x > 0.0) {
    vec3 cq = clamp(c, 0.0, 1.0);
    vec3 q = floor(cq * uQuant.y + (bayer4(floor(vUv * uRes)) - 0.5) * uQuant.z + 0.5) / uQuant.y;
    c = mix(cq, q, uQuant.x);
  }
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  // 1/4 해상도로 줄이며 밝은 부분만 뽑음 (불꽃·등불·빛기둥)
  vec3 a = texture2D(tScene, vUv + uTexel * vec2(-1.5, -1.5)).rgb;
  vec3 b = texture2D(tScene, vUv + uTexel * vec2(1.5, -1.5)).rgb;
  vec3 c = texture2D(tScene, vUv + uTexel * vec2(-1.5, 1.5)).rgb;
  vec3 d = texture2D(tScene, vUv + uTexel * vec2(1.5, 1.5)).rgb;
  // 축소 전에 추출: 작은 불꽃이 주변 어두운 픽셀과 섞여 사라지지 않게.
  // HDR 문턱은 유지해 한낮의 흰 벽이 화면 전체를 흐리지 않게 한다.
  a *= smoothstep(0.85, 1.4, max(a.r, max(a.g, a.b)));
  b *= smoothstep(0.85, 1.4, max(b.r, max(b.g, b.b)));
  c *= smoothstep(0.85, 1.4, max(c.r, max(c.g, c.b)));
  d *= smoothstep(0.85, 1.4, max(d.r, max(d.g, d.b)));
  gl_FragColor = vec4((a + b + c + d) * 0.25, 1.0);
}`;

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.227027;
  c += (texture2D(tSrc, vUv + uDir * 1.3846).rgb + texture2D(tSrc, vUv - uDir * 1.3846).rgb) * 0.316216;
  c += (texture2D(tSrc, vUv + uDir * 3.2308).rgb + texture2D(tSrc, vUv - uDir * 3.2308).rgb) * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}`;

const FULLSCREEN_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** 저해상도 렌더 + 픽셀 스냅 카메라 + 색 보정 (+ 선택: 블룸·틸트 시프트) */
/** 화면 색조 프리셋 */
export type TintPreset = 'none' | 'night' | 'fire' | 'sulfur' | 'dusk' | 'water';

/** 시간층 색 보정 프리셋 (1권 액자 구조): 현재 · 전설 · 기억. 'none' 이면 낮밤/날씨 보정만 */
export type GradePreset = 'none' | 'present' | 'legend' | 'memory';

type RGB = [number, number, number];
export interface PresetDef {
  tint: RGB; lift: RGB; sat: number; contrast: number; vignette: number; tintMix: number;
  /** 세피아 세기 (0 = 없음) 와 세피아 색 */
  sepia: number; sepiaCol: RGB;
  /** 가장자리 바램 세기 (0 = 없음) 와 바래는 색 */
  edgeFade: number; edgeCol: RGB;
  /** 필름 결 세기 (0 = 없음) */
  grain: number;
  /** 대기 원근 배율 (1 = 기본). 기억층은 조금 더 아득하게, 전설층은 세피아가 이미 평평하게 눌러 덜 */
  haze: number;
  /**
   * 팔레트 양자화 + 순서 디더: 채널당 단계 수와 섞는 세기 (0 = 끔). 전후 비교(docs/qa/book1_shots/p5/atmo/)에서 약하게(12~24 단계)
   * 걸면 필름 결과 구분되지 않고, 10 단계 아래로 세게 걸면 잡티로 읽혀 기본은 모두 끔 — ?dither=16 처럼 켜서 비교한다.
   * 단계 수는 층마다 남겨 둔다 (전설 = 굵은 인쇄, 기억 = 중간)
   */
  quantLevels: number; quant: number;
}

/** 시간층 프리셋이 없을 때 ('none' — 2권 이후 등)의 대기 원근 배율과 양자화 */
const BASE_HAZE = 1;
const BASE_QUANT_LEVELS = 24;
const BASE_QUANT = 0;
/**
 * 시간층 프리셋 — 정지 화면 한 장으로 층이 구분되게 (docs/BOOK1_PLAN.md §1.2·§9.1-3):
 * 현재 = 자연색·화로 주황·살짝 낮은 채도·어두운 비네트 / 전설 = 진한 황토 세피아·무거운 비네트·필름 결 /
 * 기억 = 채도 0.85·따뜻한 리프트·낮은 대비·가장자리가 종이빛으로 바램. HUD 는 따로 그려 영향 없음
 */
export const PRESETS: Record<Exclude<GradePreset, 'none'>, PresetDef> = {
  present: {
    tint: [1.0, 0.9, 0.76], lift: [0.014, 0.005, 0], sat: 0.88, contrast: 1.06, vignette: 0.45, tintMix: 0.5,
    sepia: 0, sepiaCol: [1, 1, 1], edgeFade: 0, edgeCol: [1, 1, 1], grain: 0,
    haze: 1, quantLevels: 24, quant: 0,
  },
  legend: {
    tint: [1.0, 0.86, 0.62], lift: [0.06, 0.04, 0.012], sat: 0.6, contrast: 0.95, vignette: 0.55, tintMix: 0.6,
    sepia: 0.82, sepiaCol: [1.14, 0.88, 0.56], edgeFade: 0, edgeCol: [1, 1, 1], grain: 0.075,
    haze: 0.8, quantLevels: 12, quant: 0,
  },
  // 기억 = 채도 0.85·따뜻함 (docs/BOOK1_SHOTS.md §0) — 들뜬 따뜻한 검정, 살짝 낮은 대비, 가장자리가 오래된 종이빛으로 바램.
  // 도입·행동·결과 어디서나 같은 값 (낮밤 보정 위에 덧입혀진다)
  memory: {
    tint: [1.05, 0.97, 0.86], lift: [0.04, 0.028, 0.012], sat: 0.85, contrast: 0.93, vignette: 0.3, tintMix: 0.62,
    sepia: 0, sepiaCol: [1, 1, 1], edgeFade: 0.5, edgeCol: [0.96, 0.88, 0.74], grain: 0.03,
    haze: 1.2, quantLevels: 18, quant: 0,
  },
};
const NO_PRESET: PresetDef = PRESETS.present;

interface GpState {
  tint: THREE.Color; lift: THREE.Color; sat: number; contrast: number; vig: number; tintMix: number; amt: number;
  sepia: number; sepiaCol: THREE.Color; edge: number; edgeCol: THREE.Color; grain: number;
  haze: number; qLevels: number; quant: number;
}
function makeGp(): GpState {
  return {
    tint: new THREE.Color(1, 1, 1), lift: new THREE.Color(0, 0, 0), sat: 1, contrast: 1, vig: 0.25, tintMix: 0, amt: 0,
    sepia: 0, sepiaCol: new THREE.Color(1, 1, 1), edge: 0, edgeCol: new THREE.Color(1, 1, 1), grain: 0,
    haze: BASE_HAZE, qLevels: BASE_QUANT_LEVELS, quant: BASE_QUANT,
  };
}
function copyGp(dst: GpState, src: GpState): void {
  dst.tint.copy(src.tint); dst.lift.copy(src.lift); dst.sat = src.sat; dst.contrast = src.contrast; dst.vig = src.vig; dst.tintMix = src.tintMix;
  dst.sepia = src.sepia; dst.sepiaCol.copy(src.sepiaCol); dst.edge = src.edge; dst.edgeCol.copy(src.edgeCol); dst.grain = src.grain;
  dst.haze = src.haze; dst.qLevels = src.qLevels; dst.quant = src.quant;
}

/** URL 켜고 끄기 (?haze=0 · ?dither=0) — 없으면 켬 */
const urlFlag = (key: string): boolean => {
  try { return new URLSearchParams(location.search).get(key) !== '0'; } catch (e) { noteError('renderer:urlFlag', e); return true; }
};
/** ?dither=1: 층별 단계 수로 세기 1 의 양자화를 켠다 · ?dither=N (N ≥ 2): 채널당 N 단계로 강제 (비교용). 없거나 0 이면 null */
const urlQuant = (): { levels: number; amt: number } | null => {
  try {
    const n = Number(new URLSearchParams(location.search).get('dither'));
    return Number.isFinite(n) && n >= 1 ? { levels: n >= 2 ? Math.min(64, n) : 0, amt: 1 } : null;
  } catch (e) { noteError('renderer:urlQuant', e); return null; }
};

/**
 * 대기 원근 (docs/BOOK1_PLAN.md §11.2 P5-C): 초점보다 near 유닛 넘게 먼 곳부터 far 유닛까지 하늘색(scene.background)으로 최대 max 만큼 섞는다.
 * 놀이 화면(50° 내려다봄)은 화면 맨 위도 초점보다 5 유닛 남짓이라 거의 그대로이고, 하늘이 보이는 낮은 컷의 원경만 물러난다.
 * 높이: 땅(y=0)에서 진하고 falloff 유닛마다 1/e 로 옅어진다 (heightMix 만큼만 — 높은 탑 꼭대기도 조금은 옅다).
 * 세기 = max × FX_PARAMS.haze × 시간층 프리셋 haze × 장 시간대 haze(scene.userData.haze, atmosphere.ts)
 */
export const HAZE_DEFAULTS = { near: 6, far: 50, max: 0.42, falloff: 5, heightMix: 0.5 };
/** 안개색 = 하늘색을 이만큼 무채색 쪽으로 (0 = 하늘색 그대로) */
const HAZE_DESAT = 0.4;

export class PixelRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.OrthographicCamera;
  /** 프리셋을 덧입힌 뒤 셰이더에 올라가는 색 (grade 는 낮밤 시스템이 매 프레임 채우는 원본) */
  private readonly effTint = new THREE.Color(1, 1, 1);
  private readonly effLift = new THREE.Color(0, 0, 0);
  private readonly effSepiaCol = new THREE.Color(1, 1, 1);
  private readonly effEdgeCol = new THREE.Color(1, 1, 1);
  private readonly gpCur = makeGp();
  private readonly gpTgt = makeGp();
  private gpFade = 0;
  private gpClock = 0;
  readonly grade: Grade = {
    tint: new THREE.Color(1, 1, 1), lift: new THREE.Color(0, 0, 0),
    saturation: 1, contrast: 1, brightness: 0, vignette: 0.25,
  };
  /** 현재 내부 해상도 (HUD가 같은 격자에 그리도록 공개). ppu: 월드 1유닛 = 텍셀 수 (세로가 VIEW_UNITS 유닛이 되게 고름) */
  readonly size = { w: 1, h: 1, scale: 1, ppu: 49 };
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3(1, 0, 0);
  private readonly followTmp = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  tilt = BASE_TILT;
  private framing = 1;
  private interiorPresentation = false;
  private presentationRain = 0;
  private readonly dist = 60;
  private rt: THREE.WebGLRenderTarget;
  /** 블룸용 1/4 해상도 타깃 둘 (밝은 곳 추출 → 가로·세로 흐림) */
  private bloomA!: THREE.WebGLRenderTarget;
  private bloomB!: THREE.WebGLRenderTarget;
  private brightMat!: THREE.ShaderMaterial;
  private blurMat!: THREE.ShaderMaterial;
  private postMesh!: THREE.Mesh;
  private fxLevel: FxLevel = 'normal';
  private fxBloom = 0;
  private fxTilt = 0;
  private fxOutline = 0;
  private fxHaze = 0;
  private fxDither = 0;
  /** 대기 원근 켜기/끄기 (?haze=0 으로 끄고 시작). 전후 비교·QA 용으로 공개 */
  hazeEnabled = urlFlag('haze');
  /** 팔레트 양자화·디더 켜기/끄기 (?dither=0 으로 끄고 시작) */
  quantEnabled = urlFlag('dither');
  /** 양자화 강제 (?dither=1 · ?dither=16 — 프리셋 세기 대신, levels 0 이면 층별 단계 수). null 이면 프리셋을 따른다 */
  quantOverride: { levels: number; amt: number } | null = urlQuant();
  /** 대기 원근 거리·세기·높이 (조정·QA 용으로 공개 — 기본 HAZE_DEFAULTS) */
  readonly hazeCfg = { ...HAZE_DEFAULTS };
  /** 초점(따라가는 대상)까지의 카메라 깊이 — 대기 원근의 기준 (follow 가 채움) */
  private focusDepth = 60;
  private readonly focusTmp = new THREE.Vector3();
  private readonly postScene = new THREE.Scene();
  private readonly postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly postMat: THREE.ShaderMaterial;
  private readonly onResize: (() => void)[] = [];
  /** 컨텍스트 손실·복구 감시 (잃은 동안 render 를 건너뜀) */
  readonly gl: GlContextWatch;
  /** 컨텍스트가 돌아왔는데 렌더 타깃을 다시 만들지 못했을 때 (main.ts 가 새로 고침 안내를 띄움) */
  onRestoreFailed: ((err: unknown) => void) | null = null;

  /** WebGL 을 못 만들거나 초기화가 실패하면 만든 것을 치우고 GraphicsInitError 를 던짐 (main.ts 가 안내 화면을 띄움) */
  constructor(parent: HTMLElement) {
    let created: THREE.WebGLRenderer | undefined;
    try {
      // stencil: 플레이어 외곽선(entities/player.ts 의 stencilWrite)이 메인 타깃의 스텐실을 씀 → 유지
      this.renderer = created = new THREE.WebGLRenderer({ antialias: false, stencil: true });
      this.renderer.setPixelRatio(1);
      // 한 프레임에 render 를 여러 번 부르므로(장면 + 후처리) 통계는 프레임 시작에 직접 비움
      this.renderer.info.autoReset = false;
      this.renderer.shadowMap.enabled = true;
      // 그림자 맵은 shadowRate 프레임에 한 번만 다시 그린다 (render() 가 needsUpdate 를 직접 켬). 그림자 패스는 본 패스만큼의 드로우콜·유니폼 할당이 또 드는데, 움직이는 그림자도 한 프레임 늦는 것은 눈에 안 띈다
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      parent.appendChild(this.renderer.domElement);

      // 블룸이 1 을 넘는 밝기(HDR)를 쓰려고 HalfFloat. 그 타깃에 그릴 수 있는 확장이 없는 기기는 8비트로 폴백(블룸만 약해짐)
      const ext = this.renderer.extensions;
      const hdrType = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
      this.rt = new THREE.WebGLRenderTarget(1, 1, {
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        depthBuffer: true, stencilBuffer: true, type: hdrType,
        // 윤곽선용 깊이 읽기. 스텐실(플레이어 외곽선)을 유지하려고 깊이+스텐실 형식
        depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type, undefined, undefined, undefined, undefined, undefined, undefined, THREE.DepthStencilFormat),
      });
      this.postMat = new THREE.ShaderMaterial({
        uniforms: {
          tScene: { value: this.rt.texture },
          uTint: { value: this.effTint }, uLift: { value: this.effLift },
          uSat: { value: 1 }, uContrast: { value: 1 }, uBright: { value: 0 }, uVignette: { value: 0.25 },
          uRes: { value: new THREE.Vector2(1, 1) },
          tBloom: { value: null }, uBloom: { value: 0 }, uTilt: { value: 0 }, uFocus: { value: 0.5 },
          tDepth: { value: this.rt.depthTexture }, uOutline: { value: 0 }, uDepthStep: { value: 0.6 / (CAMERA_FAR - CAMERA_NEAR) },
          uNight: { value: 0 }, uSepia: { value: 0 }, uSepiaCol: { value: this.effSepiaCol }, uEdgeFade: { value: 0 }, uEdgeCol: { value: this.effEdgeCol },
          uGrain: { value: 0 }, uGrainSeed: { value: 0 },
          uHaze: { value: 0 }, uHazeCol: { value: new THREE.Color(0, 0, 0) },
          uHazeDepth: { value: new THREE.Vector4(CAMERA_NEAR, CAMERA_FAR - CAMERA_NEAR, HAZE_DEFAULTS.near, HAZE_DEFAULTS.far) },
          uHazeView: { value: new THREE.Vector4(-1, 1, -1, 1) }, uHazeWY: { value: new THREE.Vector4(0, 0, 0, 0) },
          uHazeH: { value: new THREE.Vector3(HAZE_DEFAULTS.falloff, HAZE_DEFAULTS.heightMix, 60) },
          uQuant: { value: new THREE.Vector3(0, BASE_QUANT_LEVELS, 1) },
        },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: GRADE_FRAG,
        depthTest: false, depthWrite: false,
      });
      this.postMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMat);
      this.postScene.add(this.postMesh);
      const bloomOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, type: hdrType };
      this.bloomA = new THREE.WebGLRenderTarget(1, 1, bloomOpts);
      this.bloomB = new THREE.WebGLRenderTarget(1, 1, bloomOpts);
      this.postMat.uniforms.tBloom.value = this.bloomA.texture;
      const fsq = { vertexShader: FULLSCREEN_VERT, depthTest: false, depthWrite: false };
      this.brightMat = new THREE.ShaderMaterial({ ...fsq, fragmentShader: BRIGHT_FRAG, uniforms: { tScene: { value: this.rt.texture }, uTexel: { value: new THREE.Vector2(1, 1) } } });
      this.blurMat = new THREE.ShaderMaterial({ ...fsq, fragmentShader: BLUR_FRAG, uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } } });

      this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, CAMERA_NEAR, CAMERA_FAR);
      this.setTilt(BASE_TILT);
      // 창 크기를 끌어 바꾸는 동안 이벤트가 프레임마다 쏟아지는데, fit 은 렌더 타깃을 다시 만들어 무거움 → 멈춘 뒤 한 번만
      let resizeTimer: ReturnType<typeof setTimeout> | null = null;
      window.addEventListener('resize', () => {
        if (resizeTimer !== null) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { resizeTimer = null; this.fit(); }, RESIZE_SETTLE_MS);
      });
      this.fit();
      this.gl = new GlContextWatch(this.renderer.domElement, () => this.restoreTargets(), (e) => this.onRestoreFailed?.(e));
      let coarse = false;
      let memGB: number | undefined;
      try {
        if (typeof matchMedia === 'function') {
          coarse = matchMedia('(pointer: coarse)').matches;
        }
      } catch (e) { noteError('renderer:pointerQuery', e); }
      try {
        if (typeof navigator !== 'undefined') {
          memGB = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
        }
      } catch (e) { noteError('renderer:deviceMemory', e); }
      this.setFx(loadFx(defaultFxFor({ coarse, memGB })));
    } catch (err) {
      try { created?.domElement.remove(); created?.dispose(); } catch (e) { noteError('pixelRenderer:1', e); /* 치우다 실패해도 원인을 그대로 알림 */ }
      throw new GraphicsInitError(err);
    }
  }

  /**
   * 컨텍스트가 돌아온 뒤: three 가 자기 상태를 다시 만든 다음, 렌더 타깃(HalfFloat)·색 보정 셰이더를 GPU 에 다시 올리게 함.
   * 지오메트리·캔버스 텍스처는 CPU 쪽 데이터가 있어 다음 그리기에서 저절로 다시 올라감
   */
  private restoreTargets() {
    this.rt.dispose(); this.bloomA.dispose(); this.bloomB.dispose();
    this.postMat.needsUpdate = true; this.brightMat.needsUpdate = true; this.blurMat.needsUpdate = true;
    this.fit();
  }

  /** 내부 해상도가 바뀔 때 호출 (HUD 캔버스 크기 맞춤용) */
  resized(fn: () => void) {
    this.onResize.push(fn);
    fn();
  }

  /** 정수 배율·PPU 를 고르고, 창을 꽉 채우도록 내부 해상도·카메라 절두체를 갱신 */
  private fit() {
    const vp = pickViewport(innerWidth, innerHeight, TARGET_H, VIEW_UNITS);
    const { w, h, scale } = vp;
    Object.assign(this.size, vp);
    this.renderer.setSize(w, h, false);
    this.rt.setSize(w, h);
    const bw = Math.max(1, Math.ceil(w / 4)), bh = Math.max(1, Math.ceil(h / 4));
    this.bloomA.setSize(bw, bh); this.bloomB.setSize(bw, bh);
    this.brightMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.postMat.uniforms.uRes.value.set(w, h);
    const c = this.renderer.domElement;
    c.style.width = `${w * scale}px`;
    c.style.height = `${h * scale}px`;
    // 항해 전경의 최소 가로 폭(fitWidth)은 CameraRig 가 매 프레임 setFraming 으로 새 폭에 다시 맞춘다
    // 세로 화면(폰): 가로로 PORTRAIT_FIT_UNITS 유닛은 담기도록 구도의 하한을 둔다 (안 그러면 가로 약 5유닛만 보여 주변이 잘린다)
    this.portrait = innerHeight > innerWidth * 1.15;
    this.portraitFloor = this.portrait ? framingForWidth(vp, this.portraitFit) : 0;
    if (this.framing < this.portraitFloor) this.framing = this.portraitFloor;
    else if (this.framing > this.wantFraming) this.framing = Math.max(this.wantFraming, this.portraitFloor);
    // 화면 방향이 바뀌면 초점 높이를 새 기준으로 바로 맞춘다 (위젯 예약 구역이 있으면 그 자리로)
    this.focusTop = reservedFocusFromTop(this.focusBase(), this.reserve);
    this.shiftTex = this.focusShiftTexels();
    this.applyFrustum();
    for (const fn of this.onResize) fn();
  }

  private applyFrustum() {
    const { halfW, halfH } = viewHalfExtent(this.size, this.framing);
    // 세로 화면·위젯 예약 구역: 절두체를 아래로 옮겨 플레이어가 화면 위쪽에 오게 한다. 이동량은 정수 텍셀로 맞춰 픽셀 격자를 유지한다.
    const shift = this.shiftTex * this.framing / this.size.ppu;
    Object.assign(this.camera, { left: -halfW, right: halfW, top: halfH - shift, bottom: -halfH - shift });
    this.camera.updateProjectionMatrix();
  }

  /** 정수 배율 확대 (커스터마이징 미리보기 등). 정수라 픽셀이 반듯하게 유지됨 */
  setZoom(z: number) {
    this.camera.zoom = Math.max(1, Math.round(z));
    this.camera.updateProjectionMatrix();
  }

  private portraitFloor = 0;
  private portrait = false;
  /** 세로 화면에서 지금 가로로 담는 폭 (유닛) — 컷신 15, 놀이 8 사이를 오간다 (setPortraitPlay) */
  private portraitFit = PORTRAIT_FIT_UNITS;
  /** 세로 화면 (화각 하한이 걸림) — 연출이 세로에서 근접(확대 2)을 고를 때 */
  get isPortrait(): boolean { return this.portrait; }
  /** 지금 세로 화각 하한이 담는 가로 폭 (유닛, QA·테스트용) */
  get portraitFitUnits(): number { return this.portraitFit; }

  /**
   * 세로 화면에서 놀이 중(play=true)이면 화각 하한을 PORTRAIT_PLAY_FIT_UNITS 폭으로, 컷신 중이면 PORTRAIT_FIT_UNITS 폭으로
   * dt 동안 부드럽게 옮긴다. 매 프레임 부른다. dt<=0 이면 바로. 가로 화면에서는 아무것도 하지 않는다. 할당 없음
   */
  setPortraitPlay(play: boolean, dt: number): void {
    if (!this.portrait) return;
    const want = play ? PORTRAIT_PLAY_FIT_UNITS : PORTRAIT_FIT_UNITS;
    if (this.portraitFit === want) return;
    const k = dt <= 0 ? 1 : 1 - Math.exp(-dt * PORTRAIT_FIT_RATE);
    this.portraitFit += (want - this.portraitFit) * k;
    if (Math.abs(want - this.portraitFit) < 0.02) this.portraitFit = want;
    this.portraitFloor = framingForWidth(this.size, this.portraitFit);
    const next = Math.max(this.wantFraming, this.portraitFloor);
    if (next === this.framing) return;
    this.framing = next;
    this.applyFrustum();
  }
  private wantFraming = 1;
  /** 주인공(따라가는 초점)을 둘 화면 위에서의 비율 — 지금 값과 위젯이 덮는 아래 비율 */
  private focusTop = LANDSCAPE_FOCUS_FROM_TOP;
  private reserve = 0;
  /** focusTop 을 정수 텍셀로 바꾼 절두체 이동량 (바뀔 때만 절두체를 다시 계산) */
  private shiftTex = 0;
  private focusBase(): number { return this.portraitFloor > 0 ? PORTRAIT_FOCUS_FROM_TOP : LANDSCAPE_FOCUS_FROM_TOP; }
  private focusShiftTexels(): number { return Math.round((0.5 - this.focusTop) * this.size.h); }
  /** 지금 주인공을 두는 화면 높이 비율 (위에서, QA·테스트용) */
  get focusFromTop(): number { return this.focusTop; }

  /**
   * 화면 아래 reserve(0~1) 만큼을 위젯이 덮는다 — 주인공이 남은 위쪽에 오도록 초점 높이를 dt 동안 부드럽게 옮긴다.
   * 매 프레임 부른다 (위젯이 없으면 0). dt<=0(QA 시계 고정)이면 바로 목표로. 할당 없음
   */
  setScreenReserve(reserve: number, dt: number): void {
    this.reserve = reserve > 0 ? reserve : 0;
    const want = reservedFocusFromTop(this.focusBase(), this.reserve);
    if (this.focusTop === want) return;
    const k = dt <= 0 ? 1 : 1 - Math.exp(-dt * RESERVE_FOCUS_RATE);
    this.focusTop += (want - this.focusTop) * k;
    if (Math.abs(want - this.focusTop) < 0.5 / Math.max(1, this.size.h)) this.focusTop = want;
    const st = this.focusShiftTexels();
    if (st !== this.shiftTex) { this.shiftTex = st; this.applyFrustum(); }
  }
  /** 지금 카메라가 평소보다 얼마나 넓게 보는가 (1 = 평소) */
  get viewFraming() { return this.framing; }

  /** 컷신의 넓은 구도. 렌더 타깃 재할당 없이 절두체와 픽셀 스냅만 함께 바꾼다. */
  setFraming(value: number, fitWidth = 0) {
    // 세로 화면에서도 항해 전경의 방주 전체를 보여 준다. 평소 배율은 기존 범위를 유지한다.
    const want = Math.max(THREE.MathUtils.clamp(value, 1, fitWidth > 0 ? 8 : 4), framingForWidth(this.size, fitWidth));
    this.wantFraming = want;
    const next = Math.max(want, this.portraitFloor);
    if (next === this.framing) return;
    this.framing = next;
    this.applyFrustum();
  }

  /** 카메라 기울기 (도, 수평=0). 낮을수록 하늘과 먼 산이 보임 */
  setTilt(deg: number) {
    this.tilt = deg;
    const t = THREE.MathUtils.degToRad(deg);
    this.forward.set(0, -Math.sin(t), -Math.cos(t));
    this.up.set(0, Math.cos(t), -Math.sin(t));
  }

  /** 대상 위치를 카메라 평면 기준 텍셀 격자에 스냅해서 흔들림 제거 */
  follow(target: THREE.Vector3) {
    const ppu = this.size.ppu * this.camera.zoom / this.framing;
    const x = Math.round(target.dot(this.right) * ppu) / ppu;
    const y = Math.round(target.dot(this.up) * ppu) / ppu;
    const z = target.dot(this.forward);
    const focus = this.followTmp.copy(this.right).multiplyScalar(x)
      .addScaledVector(this.up, y)
      .addScaledVector(this.forward, z);
    // 넓은 세로 전경에서는 화면 아래의 광선도 수면 위에서 시작해야 한다.
    // 직교 투영의 구도는 유지하면서 가까운 절단면이 전경을 잘라내지 않게 물러난다.
    const halfH = Math.max(this.camera.top, -this.camera.bottom) / this.camera.zoom;
    const dist = Math.max(this.dist, halfH * Math.max(0, this.up.y) / Math.max(.1, -this.forward.y) + 10);
    this.focusDepth = dist;
    const far = Math.max(260, dist + 100);
    if (this.camera.far !== far) { this.camera.far = far; this.camera.updateProjectionMatrix(); }
    this.camera.position.copy(focus).addScaledVector(this.forward, -dist);
    this.camera.lookAt(focus);
    if (this.shakeIntensity > 0 && this.shakeEnabled) {
      const t = (performance.now() - this.shakeStart) / this.shakeDuration;
      if (t >= 1) {
        this.shakeIntensity = 0;
      } else {
        const k = this.shakeIntensity * (1 - t);
        this.camera.position.x += (Math.random() - 0.5) * k;
        this.camera.position.z += (Math.random() - 0.5) * k;
      }
    }
    // 틸트 시프트의 초점 띠가 화면에서 따라가는 지점의 세로 위치(0~1)
    this.camera.updateMatrixWorld();
    this.postMat.uniforms.uFocus.value = this.focusTmp.copy(target).project(this.camera).y * 0.5 + 0.5;
  }

  /** 화면 효과 단계를 바꿈 (끔·낮음·보통·높음). 바로 다음 프레임부터 적용 */
  setFx(level: FxLevel) {
    this.fxLevel = level;
    this.fxBloom = FX_PARAMS[level].bloom;
    this.fxTilt = FX_PARAMS[level].tilt;
    this.fxOutline = FX_PARAMS[level].outline;
    this.fxHaze = FX_PARAMS[level].haze;
    this.fxDither = FX_PARAMS[level].dither;
    fxRuntime.level = level;
  }
  get fx(): FxLevel { return this.fxLevel; }

  applyTint(r: number, g: number, b: number, _a = 0.3) {
    this.grade.tint.setRGB(r, g, b);
  }

  applyTintPreset(preset: TintPreset) {
    switch (preset) {
      case 'night':
        this.grade.tint.setRGB(0.35, 0.45, 0.75);
        this.grade.saturation = 0.75;
        break;
      case 'fire':
        this.grade.tint.setRGB(1.0, 0.55, 0.25);
        this.grade.saturation = 1.3;
        break;
      case 'sulfur':
        this.grade.tint.setRGB(0.9, 0.8, 0.25);
        this.grade.saturation = 1.2;
        break;
      case 'dusk':
        this.grade.tint.setRGB(0.9, 0.55, 0.55);
        this.grade.saturation = 1.0;
        break;
      case 'water':
        this.grade.tint.setRGB(0.4, 0.7, 0.9);
        this.grade.saturation = 1.0;
        break;
      case 'none':
      default:
        this.grade.tint.setRGB(1, 1, 1);
        this.grade.saturation = 1.0;
        break;
    }
  }

  /**
   * 시간층 프리셋을 고른다 (할당 없음). fadeSec 동안 부드럽게 넘어간다 (0 = 즉시).
   * 낮밤/날씨 보정(grade) 위에 덧입혀지므로 'none' 으로 돌리면 원래대로 돌아온다.
   */
  setGradePreset(name: GradePreset, fadeSec = 0): void {
    const t = this.gpTgt;
    if (name === 'none') {
      t.amt = 0;
    } else {
      const d = PRESETS[name] ?? NO_PRESET;
      t.tint.setRGB(d.tint[0], d.tint[1], d.tint[2]);
      t.lift.setRGB(d.lift[0], d.lift[1], d.lift[2]);
      t.sat = d.sat; t.contrast = d.contrast; t.vig = d.vignette; t.tintMix = d.tintMix; t.amt = 1;
      t.sepia = d.sepia; t.sepiaCol.setRGB(d.sepiaCol[0], d.sepiaCol[1], d.sepiaCol[2]);
      t.edge = d.edgeFade; t.edgeCol.setRGB(d.edgeCol[0], d.edgeCol[1], d.edgeCol[2]); t.grain = d.grain;
      t.haze = d.haze; t.qLevels = d.quantLevels; t.quant = d.quant;
    }
    this.gradePresetName = name;
    this.gpFade = Math.max(0, fadeSec);
    if (this.gpFade === 0) {
      const c = this.gpCur;
      if (name !== 'none') copyGp(c, t);
      c.amt = t.amt;
    } else if (name !== 'none' && this.gpCur.amt === 0) {
      // 꺼진 상태에서 켜질 때는 목표 파라미터에서 시작해 amt 만 올린다
      copyGp(this.gpCur, t);
    }
  }
  get gradePresetAmount(): number { return this.gpCur.amt; }
  /** 마지막으로 고른 시간층 프리셋 (QA·테스트용) */
  gradePresetName: GradePreset = 'none';

  /** 프리셋 보간 한 걸음 + 셰이더 색 계산 (할당 없음) */
  private applyPreset(now: number): void {
    const c = this.gpCur, t = this.gpTgt, g = this.grade;
    const dt = this.gpClock === 0 ? 0 : Math.min(0.25, (now - this.gpClock) / 1000);
    this.gpClock = now;
    const k = this.gpFade <= 0 ? 1 : 1 - Math.exp(-dt / (this.gpFade * 0.4));
    if (c.amt !== t.amt || c.sat !== t.sat || c.vig !== t.vig || c.contrast !== t.contrast || c.tintMix !== t.tintMix
      || c.sepia !== t.sepia || c.edge !== t.edge || c.grain !== t.grain
      || c.haze !== t.haze || c.qLevels !== t.qLevels || c.quant !== t.quant) {
      c.amt += (t.amt - c.amt) * k; if (Math.abs(t.amt - c.amt) < 0.002) c.amt = t.amt;
      if (t.amt > 0) {
        c.sat += (t.sat - c.sat) * k; c.contrast += (t.contrast - c.contrast) * k; c.vig += (t.vig - c.vig) * k; c.tintMix += (t.tintMix - c.tintMix) * k;
        c.tint.lerp(t.tint, k); c.lift.lerp(t.lift, k);
        c.sepia += (t.sepia - c.sepia) * k; c.edge += (t.edge - c.edge) * k; c.grain += (t.grain - c.grain) * k;
        c.sepiaCol.lerp(t.sepiaCol, k); c.edgeCol.lerp(t.edgeCol, k);
        if (Math.abs(t.sepia - c.sepia) < 0.002) c.sepia = t.sepia;
        if (Math.abs(t.edge - c.edge) < 0.002) c.edge = t.edge;
        if (Math.abs(t.grain - c.grain) < 0.0005) c.grain = t.grain;
        if (Math.abs(t.sat - c.sat) < 0.002) c.sat = t.sat;
        if (Math.abs(t.vig - c.vig) < 0.002) c.vig = t.vig;
        if (Math.abs(t.contrast - c.contrast) < 0.002) c.contrast = t.contrast;
        if (Math.abs(t.tintMix - c.tintMix) < 0.002) c.tintMix = t.tintMix;
        c.haze += (t.haze - c.haze) * k; c.qLevels += (t.qLevels - c.qLevels) * k; c.quant += (t.quant - c.quant) * k;
        if (Math.abs(t.haze - c.haze) < 0.002) c.haze = t.haze;
        if (Math.abs(t.qLevels - c.qLevels) < 0.05) c.qLevels = t.qLevels;
        if (Math.abs(t.quant - c.quant) < 0.002) c.quant = t.quant;
      }
    }
    const a = c.amt;
    this.effTint.copy(g.tint);
    this.effLift.copy(g.lift);
    this.presetHaze = BASE_HAZE + (c.haze - BASE_HAZE) * a;
    this.presetQLevels = BASE_QUANT_LEVELS + (c.qLevels - BASE_QUANT_LEVELS) * a;
    this.presetQuant = BASE_QUANT + (c.quant - BASE_QUANT) * a;
    if (a <= 0) return;
    this.effTint.lerp(c.tint, c.tintMix * a);
    this.effLift.lerp(c.lift, a * 0.8);
    this.presetSat = g.saturation + (c.sat - g.saturation) * a;
    this.presetContrast = g.contrast + (c.contrast - g.contrast) * a;
    this.presetVig = g.vignette + (Math.max(c.vig, g.vignette * 0.3) - g.vignette) * a;
    this.effSepiaCol.copy(c.sepiaCol);
    this.effEdgeCol.copy(c.edgeCol);
  }
  private presetSat = 1;
  private presetContrast = 1;
  private presetVig = 0.25;
  private presetHaze = BASE_HAZE;
  private presetQLevels = BASE_QUANT_LEVELS;
  private presetQuant = BASE_QUANT;

  /** 대기 원근·양자화 유니폼 (render 가 매 프레임 부른다, 할당 없음) */
  private applyAtmosphere(): void {
    const u = this.postMat.uniforms, sc = this.scene, cam = this.camera;
    const bg = sc.background;
    const sh = sc.userData.haze;
    const sceneHaze = typeof sh === 'number' ? Math.max(0, sh) : 1;
    const haze = this.hazeEnabled && bg instanceof THREE.Color ? this.fxHaze * this.presetHaze * sceneHaze * this.hazeCfg.max : 0;
    u.uHaze.value = haze;
    if (haze > 0) {
      // 하늘색을 HAZE_DESAT 만큼 회색 쪽으로: 맑은 청록 하늘 그대로 섞으면 흙벽돌 원경이 차가운 푸른 막처럼 보였다 (먼지 낀 대기)
      const hc = (u.uHazeCol.value as THREE.Color).copy(bg as THREE.Color);
      const hl = hc.r * 0.3 + hc.g * 0.59 + hc.b * 0.11;
      hc.setRGB(hc.r + (hl - hc.r) * HAZE_DESAT, hc.g + (hl - hc.g) * HAZE_DESAT, hc.b + (hl - hc.b) * HAZE_DESAT);
      (u.uHazeDepth.value as THREE.Vector4).set(cam.near, cam.far - cam.near, this.hazeCfg.near, this.hazeCfg.far);
      const z = cam.zoom || 1;
      (u.uHazeView.value as THREE.Vector4).set(cam.left / z, cam.right / z, cam.bottom / z, cam.top / z);
      const e = cam.matrixWorld.elements;
      // 월드 y = 카메라 y + 오른쪽축.y·x + 위축.y·y + 앞축.y·깊이 (앞축 = -z 열)
      (u.uHazeWY.value as THREE.Vector4).set(e[13], e[1], e[5], -e[9]);
      (u.uHazeH.value as THREE.Vector3).set(this.hazeCfg.falloff, this.hazeCfg.heightMix, this.focusDepth);
    }
    const q = u.uQuant.value as THREE.Vector3;
    const qo = this.quantOverride;
    q.x = this.quantEnabled ? this.fxDither * (qo ? qo.amt : this.presetQuant) : 0;
    q.y = Math.max(2, qo && qo.levels > 0 ? qo.levels : this.presetQLevels);
  }

  toVista() {
    this.setTilt(18);
    this.setFraming(2.0);
  }

  resetTilt() {
    this.setTilt(BASE_TILT);
    this.setFraming(1.0);
  }

  // 카메라 흔들림: 타이머 없이 시계로 계산해 follow() 가 매 프레임 적용한다 (겹쳐 불러도 마지막 것으로 교체됨)
  /** QA 시계 고정(devHooks.freeze) 동안 끄는 카메라 흔들림 — 흔들림은 실제 시계·난수라 같은 순간 두 캡처가 달라진다 */
  shakeEnabled = true;
  private shakeStart = 0;
  private shakeDuration = 0;
  private shakeIntensity = 0;
  shake(intensity = 0.3, duration = 0.4) {
    this.shakeStart = performance.now();
    this.shakeDuration = Math.max(0.001, duration) * 1000;
    this.shakeIntensity = intensity;
  }

  /** 실내는 우리와 바닥까지 선명하게, 비 오는 화면은 후광을 줄여 윤곽을 유지한다. */
  setScenePresentation(indoor: boolean, rain: number) {
    this.interiorPresentation = indoor;
    this.presentationRain = Math.max(0, Math.min(1, rain));
  }

  /** 디버그용: 마지막 프레임의 그리기 호출·삼각형 수와 GPU 에 올라가 있는 지오메트리·텍스처 수 */
  renderStats() {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures };
  }

  /** 씬 자식 수가 바뀔 때만 한 번 훑어, 투명+양면 재질을 단일 패스로 고정한다 (three 는 이런 재질을 그릴 때마다 side 를 바꾸고 needsUpdate 를 켜서 프로그램 키를 매 프레임 다시 계산·할당한다). */
  /** 그림자 맵을 몇 프레임마다 다시 그리나 (1 = 매 프레임). 개발 훅으로 바꿔 비교할 수 있다 */
  shadowRate = 2;
  private shadowTick = 0;
  private sweptChildren = -1;
  private readonly fixMaterial = (o: THREE.Object3D) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!m) return;
    if (Array.isArray(m)) { for (let i = 0; i < m.length; i++) this.fixOne(m[i]); } else this.fixOne(m);
  };
  private fixOne(m: THREE.Material) {
    if (m.transparent && m.side === THREE.DoubleSide) m.forceSinglePass = true;
  }

  render() {
    if (this.gl.lost || this.gl.failed) return;
    if (this.scene.children.length !== this.sweptChildren) {
      this.sweptChildren = this.scene.children.length;
      this.scene.traverse(this.fixMaterial);
    }
    const u = this.postMat.uniforms, g = this.grade;
    this.renderer.info.reset();
    this.applyPreset(performance.now());
    const pa = this.gpCur.amt > 0;
    u.uSat.value = pa ? this.presetSat : g.saturation;
    u.uContrast.value = pa ? this.presetContrast : g.contrast;
    u.uBright.value = g.brightness;
    u.uVignette.value = pa ? this.presetVig : g.vignette;
    const ga = this.gpCur.amt;
    u.uSepia.value = this.gpCur.sepia * ga;
    u.uEdgeFade.value = this.gpCur.edge * ga;
    u.uGrain.value = this.gpCur.grain * ga;
    this.applyAtmosphere();
    // 필름 결은 약 12fps 로 바뀐다. QA 시계 고정(shakeEnabled=false) 중에는 같은 화면이 나오게 멈춘다
    if (this.shakeEnabled && u.uGrain.value > 0) u.uGrainSeed.value = Math.floor(performance.now() / 83) % 977;
    // 밤 보정: 대기(atmosphere.ts)가 scene.userData.night 에 0~1 로 둔다
    const nt = this.scene.userData.night;
    // 전설층(세피아)은 밝기만 남기므로 밤 보정을 그대로 얹으면 탑·인형이 검게 묻힌다 → 세피아만큼 밤을 덜어 준다
    u.uNight.value = (typeof nt === 'number' ? Math.min(1, Math.max(0, nt)) : 0) * (1 - 0.6 * u.uSepia.value);
    // 카메라를 눕힌 컷신(하늘이 보임)에서는 흐림을 줄임
    u.uTilt.value = this.fxTilt * Math.min(1, Math.max(0, (this.tilt - 30) / (BASE_TILT - 30)))
      * (this.interiorPresentation ? .22 : 1) / Math.sqrt(this.framing);
    u.uBloom.value = this.fxBloom * (this.interiorPresentation ? .72 : 1 - this.presentationRain * .22);
    // 실내 연출·컷신(카메라를 눕힘)에서는 윤곽을 줄임
    u.uOutline.value = this.fxOutline * (this.interiorPresentation ? 0.7 : 1) * Math.min(1, Math.max(0, (this.tilt - 30) / (BASE_TILT - 30)));
    this.renderer.shadowMap.needsUpdate = this.shadowRate <= 1 || (this.shadowTick++ % this.shadowRate) === 0;
    this.renderer.setRenderTarget(this.rt);
    this.renderer.render(this.scene, this.camera);
    if (this.fxBloom > 0) this.renderBloom();
    this.renderer.setRenderTarget(null);
    this.postMesh.material = this.postMat;
    this.renderer.render(this.postScene, this.postCam);
  }

  /** 밝은 곳만 뽑아 1/4 해상도에서 가로·세로로 흐림 (결과는 bloomA) */
  private renderBloom() {
    const r = this.renderer, m = this.postMesh;
    m.material = this.brightMat;
    r.setRenderTarget(this.bloomA); r.render(this.postScene, this.postCam);
    const bw = this.bloomA.width, bh = this.bloomA.height;
    m.material = this.blurMat;
    this.blurMat.uniforms.tSrc.value = this.bloomA.texture; this.blurMat.uniforms.uDir.value.set(1 / bw, 0);
    r.setRenderTarget(this.bloomB); r.render(this.postScene, this.postCam);
    this.blurMat.uniforms.tSrc.value = this.bloomB.texture; this.blurMat.uniforms.uDir.value.set(0, 1 / bh);
    r.setRenderTarget(this.bloomA); r.render(this.postScene, this.postCam);
  }
}
