import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/core/rng.ts';
import { sampleAt } from '../src/world/terrain/heightfield.ts';
import { TerrainGrid } from '../src/world/terrain/terrainGrid.ts';
import { buildTerrainChunks } from '../src/world/terrain/terrainMesh.ts';
import { testField } from './helpers.ts';


describe('TerrainGrid', () => {
  it('같은 시드면 같은 격자, 다른 시드면 다른 격자', () => {
    const hf = testField();
    const a = new TerrainGrid(hf, 0.3, 7);
    const b = new TerrainGrid(hf, 0.3, 7);
    const c = new TerrainGrid(hf, 0.3, 8);
    expect(Array.from(a.vx)).toEqual(Array.from(b.vx));
    expect(Array.from(a.vx)).not.toEqual(Array.from(c.vx));
  });

  it('가장자리 정점은 흔들지 않고, 안쪽은 칸의 ±jitter/2 안에서만 흔든다', () => {
    const hf = testField();
    const g = new TerrainGrid(hf, 0.3, 7);
    for (let j = 0; j < hf.nz; j++) {
      for (let i = 0; i < hf.nx; i++) {
        const k = j * hf.nx + i;
        const ox = hf.originX + i * hf.dx;
        const oz = hf.originZ + j * hf.dz;
        const edge = i === 0 || j === 0 || i === hf.nx - 1 || j === hf.nz - 1;
        if (edge) {
          expect(g.vx[k]).toBeCloseTo(ox, 4);
          expect(g.vz[k]).toBeCloseTo(oz, 4);
        } else {
          expect(Math.abs(g.vx[k] - ox)).toBeLessThanOrEqual(0.15 * hf.dx + 1e-4);
          expect(Math.abs(g.vz[k] - oz)).toBeLessThanOrEqual(0.15 * hf.dz + 1e-4);
        }
      }
    }
  });

  it('jitter 범위 밖은 거부', () => {
    expect(() => new TerrainGrid(testField(), 0.6, 1)).toThrow();
  });

  it('정점 위치에서는 표본 높이를 돌려준다', () => {
    const hf = testField();
    const g = new TerrainGrid(hf, 0.3, 7);
    for (const [i, j] of [[5, 5], [10, 20], [hf.nx - 2, hf.nz - 2], [0, 0]]) {
      const k = j * hf.nx + i;
      expect(g.heightAt(g.vx[k], g.vz[k])).toBeCloseTo(sampleAt(hf, i, j), 4);
    }
  });

  it('무작위 1,000점에서 메시 레이캐스트와 1cm 안으로 일치 (합격 기준 2)', () => {
    const hf = testField();
    const g = new TerrainGrid(hf, 0.3, 7);
    const chunks = buildTerrainChunks(g, 16);
    const mat = new MeshBasicMaterial({ side: DoubleSide });
    const meshes = chunks.map((c) => new Mesh(c.geometry, mat));
    for (const m of meshes) m.updateMatrixWorld(true);
    const ray = new Raycaster();
    const down = new Vector3(0, -1, 0);
    const rnd = makeRng(42);
    let worst = 0;
    for (let n = 0; n < 1000; n++) {
      const x = hf.originX + 0.01 + rnd() * (hf.sizeX - 0.02);
      const z = hf.originZ + 0.01 + rnd() * (hf.sizeZ - 0.02);
      ray.set(new Vector3(x, 500, z), down);
      const hit = ray.intersectObjects(meshes, false)[0];
      expect(hit, `no mesh hit at ${x},${z}`).toBeDefined();
      const h = g.heightAt(x, z);
      worst = Math.max(worst, Math.abs(h - hit.point.y));
    }
    expect(worst).toBeLessThan(0.01);
  });

  it('범위 안팎 어디서든 NaN 이 아니다', () => {
    const hf = testField();
    const g = new TerrainGrid(hf, 0.5, 3);
    const rnd = makeRng(9);
    for (let n = 0; n < 2000; n++) {
      const x = hf.originX - 10 + rnd() * (hf.sizeX + 20);
      const z = hf.originZ - 10 + rnd() * (hf.sizeZ + 20);
      expect(Number.isNaN(g.heightAt(x, z))).toBe(false);
    }
  });
});
