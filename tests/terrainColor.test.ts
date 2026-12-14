import { describe, expect, it } from 'vitest';
import {
  BRIGHTNESS_JITTER, faceBrightness, hexToLinear, rockFromSlope, ROCK_SLOPE_FULL, ROCK_SLOPE_START, srgbToLinear,
} from '../src/world/terrain/terrainColor.ts';

describe('terrain color', () => {
  it('sRGB → 선형 변환', () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1);
    expect(hexToLinear('#ffffff')).toEqual([1, 1, 1]);
    expect(() => hexToLinear('red')).toThrow();
  });

  it('경사 → 바위 비율: 시작각 이하 0, 끝각 이상 1, 사이는 선형', () => {
    expect(rockFromSlope(0)).toBe(0);
    expect(rockFromSlope(ROCK_SLOPE_START)).toBe(0);
    expect(rockFromSlope((ROCK_SLOPE_START + ROCK_SLOPE_FULL) / 2)).toBeCloseTo(0.5);
    expect(rockFromSlope(ROCK_SLOPE_FULL + 5)).toBe(1);
  });

  it('명도 흔들기는 ±BRIGHTNESS_JITTER/2 안', () => {
    expect(faceBrightness(0)).toBeCloseTo(1 - BRIGHTNESS_JITTER / 2);
    expect(faceBrightness(0.999999)).toBeLessThanOrEqual(1 + BRIGHTNESS_JITTER / 2);
  });
});
