/**
 * 지형 색 규칙 (R16: 텍스처 칠하기).
 *  - 땅 종류 색은 셰이더가 땅 종류 지도(splat 텍스처)를 픽셀마다 읽어 팔레트로 섞는다 (terrainMaterial.ts)
 *  - 면 단위로 남기는 것: 경사 바위 비율(ROCK_SLOPE_START~FULL), 명도 흔들기(±BRIGHTNESS_JITTER/2)
 * 팔레트는 선형 공간 RGB.
 */

export const ROCK_SLOPE_START = 35; // 도
export const ROCK_SLOPE_FULL = 50; // 도
export const BRIGHTNESS_JITTER = 0.08;

export type Rgb = [number, number, number];

export interface TerrainPalette {
  sand: Rgb;
  dirt: Rgb;
  grass: Rgb;
  rock: Rgb;
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** '#rrggbb' → 선형 RGB */
export function hexToLinear(hex: string): Rgb {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`palette: bad color '${hex}'`);
  const v = parseInt(m[1], 16);
  return [srgbToLinear(((v >> 16) & 255) / 255), srgbToLinear(((v >> 8) & 255) / 255), srgbToLinear((v & 255) / 255)];
}

export function paletteFromHex(p: Record<'sand' | 'dirt' | 'grass' | 'rock', string>): TerrainPalette {
  return { sand: hexToLinear(p.sand), dirt: hexToLinear(p.dirt), grass: hexToLinear(p.grass), rock: hexToLinear(p.rock) };
}

/** 면 경사(도) → 바위 비율 0..1 */
export function rockFromSlope(slopeDeg: number): number {
  const t = (slopeDeg - ROCK_SLOPE_START) / (ROCK_SLOPE_FULL - ROCK_SLOPE_START);
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** [0,1) 시드 값 → 면 명도 배율 (1 ± BRIGHTNESS_JITTER/2) */
export function faceBrightness(noise01: number): number {
  return 1 + (noise01 - 0.5) * BRIGHTNESS_JITTER;
}
