import { describe, expect, it } from 'vitest';
import { paletteFromHex } from '../src/world/terrain/terrainColor.ts';
import { createTerrainMaterial, disposeTerrainMaterial, splatUvScale } from '../src/world/terrain/terrainMaterial.ts';
import type { DataTexture } from 'three';
import { validManifest } from './helpers.ts';

const palette = paletteFromHex(validManifest().terrain.palette);

describe('terrain material (텍스처 칠하기)', () => {
  it('uv 변환이 첫·끝 표본을 첫·끝 텍셀 중심에 맞춘다', () => {
    const [nx, sx] = [513, 256];
    const [a] = splatUvScale(nx, nx, sx, sx);
    const u = (x: number) => x * a + 0.5;
    expect(u(-sx / 2)).toBeCloseTo(0.5 / nx, 9);
    expect(u(sx / 2)).toBeCloseTo((nx - 0.5) / nx, 9);
    expect(u(0)).toBe(0.5);
  });

  it('땅 종류 지도 크기 그대로 텍스처를 만들고, 없으면 모래 한 가지', () => {
    const data = new Uint8Array(4 * 3 * 4);
    const m = createTerrainMaterial({ nx: 4, nz: 3, data }, palette, 10, 10);
    const tex = m.userData.splatTexture as DataTexture;
    expect([tex.image.width, tex.image.height]).toEqual([4, 3]);
    const sand = createTerrainMaterial(null, palette, 10, 10).userData.splatTexture as DataTexture;
    expect(Array.from(sand.image.data as Uint8Array).filter((_, k) => k % 4 === 0)).toEqual([255, 255, 255, 255]);
  });

  it('해제하면 텍스처도 해제된다', () => {
    const m = createTerrainMaterial(null, palette, 10, 10);
    let n = 0;
    (m.userData.splatTexture as DataTexture).addEventListener('dispose', () => n++);
    disposeTerrainMaterial(m);
    expect(n).toBe(1);
  });
});
