import { describe, expect, it } from 'vitest';
import { TerrainGrid } from '../src/world/terrain/terrainGrid.ts';
import { buildTerrainChunks, byteMapFromBuffer, sampleByteMap } from '../src/world/terrain/terrainMesh.ts';
import { testField } from './helpers.ts';

describe('terrain mesh', () => {
  it('청크를 합치면 모든 칸의 삼각형이 정확히 한 번씩 들어간다', () => {
    const hf = testField();
    const g = new TerrainGrid(hf, 0.3, 7);
    const chunks = buildTerrainChunks(g, 16);
    const tris = chunks.reduce((s, c) => s + c.geometry.getAttribute('position').count / 3, 0);
    expect(tris).toBe(g.triangleCount);
    expect(chunks.length).toBe(Math.ceil((hf.nx - 1) / 16) * Math.ceil((hf.nz - 1) / 16));
  });

  it('면 법선은 모두 위를 향하고(앞면 +Y), 한 면의 세 정점이 명도·바위 값을 공유한다', () => {
    const g = new TerrainGrid(testField(), 0.3, 7);
    for (const c of buildTerrainChunks(g)) {
      const n = c.geometry.getAttribute('normal');
      const col = c.geometry.getAttribute('color');
      const rock = c.geometry.getAttribute('rock');
      expect(rock.count).toBe(col.count);
      for (let v = 0; v < n.count; v++) expect(n.getY(v)).toBeGreaterThan(0);
      for (let f = 0; f < col.count; f += 3) {
        expect(col.getX(f + 1)).toBe(col.getX(f));
        expect(col.getZ(f + 2)).toBe(col.getZ(f));
        expect(col.getX(f)).toBeGreaterThan(0.9);
        expect(rock.getX(f + 2)).toBe(rock.getX(f));
        expect(rock.getX(f)).toBeGreaterThanOrEqual(0);
        expect(rock.getX(f)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('바이트 지도 쌍선형 표본과 크기 검사', () => {
    const m = byteMapFromBuffer(new Uint8Array([0, 0, 0, 0, 200, 100, 0, 0, 0, 0, 0, 0, 200, 100, 0, 0]).buffer, 2, 2, 'm');
    const out = new Float32Array(4);
    sampleByteMap(m, 0.5, 0.5, out);
    expect(out[0]).toBeCloseTo(100);
    expect(out[1]).toBeCloseTo(50);
    expect(() => byteMapFromBuffer(new ArrayBuffer(10), 2, 2, 'mask')).toThrow(/mask/);
  });
});
