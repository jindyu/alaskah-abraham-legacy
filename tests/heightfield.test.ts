import { describe, expect, it } from 'vitest';
import { bilinearHeight, heightfieldFromU16, makeHeightfield, sampleAt } from '../src/world/terrain/heightfield.ts';
import { testField, toU16 } from './helpers.ts';

describe('heightfield', () => {
  it('원점 중심 좌표와 표본 간격', () => {
    const hf = makeHeightfield(3, 5, 10, 20, new Float32Array(15));
    expect(hf.originX).toBe(-5);
    expect(hf.originZ).toBe(-10);
    expect(hf.dx).toBe(5);
    expect(hf.dz).toBe(5);
  });

  it('잘못된 크기를 거른다', () => {
    expect(() => makeHeightfield(1, 5, 10, 10, new Float32Array(5))).toThrow();
    expect(() => makeHeightfield(3, 3, 10, 10, new Float32Array(8))).toThrow();
    expect(() => heightfieldFromU16(new ArrayBuffer(10), 3, 3, 1, 1, 0, 1)).toThrow(/18 bytes/);
  });

  it('16비트 왕복 오차가 범위/65535 이내', () => {
    const src = testField();
    const { buf, min, max } = toU16(src);
    const hf = heightfieldFromU16(buf, src.nx, src.nz, src.sizeX, src.sizeZ, min, max);
    const tol = (max - min) / 65535;
    for (let k = 0; k < src.heights.length; k++) expect(Math.abs(hf.heights[k] - src.heights[k])).toBeLessThanOrEqual(tol);
  });

  it('쌍선형 높이는 표본점에서 표본값, 범위 밖은 가장자리', () => {
    const hf = testField();
    expect(bilinearHeight(hf, hf.originX + 3 * hf.dx, hf.originZ + 2 * hf.dz)).toBeCloseTo(sampleAt(hf, 3, 2), 5);
    expect(bilinearHeight(hf, -1e6, -1e6)).toBeCloseTo(sampleAt(hf, 0, 0), 5);
    expect(bilinearHeight(hf, 1e6, 1e6)).toBeCloseTo(sampleAt(hf, hf.nx - 1, hf.nz - 1), 5);
  });
});
