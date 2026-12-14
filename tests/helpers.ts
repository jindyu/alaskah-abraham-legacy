import { makeHeightfield, type Heightfield } from '../src/world/terrain/heightfield.ts';
import type { StageManifest } from '../src/world/stage/stageManifest.ts';

/** 언덕·골짜기·급경사가 섞인 시험용 하이트필드. */
export function testField(nx = 65, nz = 49, sizeX = 128, sizeZ = 96): Heightfield {
  const h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = -sizeX / 2 + (i * sizeX) / (nx - 1);
      const z = -sizeZ / 2 + (j * sizeZ) / (nz - 1);
      const bump = Math.max(0, 14 - Math.hypot(x - 20, z + 10)) * 1.6; // 급경사 언덕
      h[j * nx + i] = 4 * Math.sin(x * 0.09) + 3 * Math.cos(z * 0.13) + bump;
    }
  }
  return makeHeightfield(nx, nz, sizeX, sizeZ, h);
}

/** 하이트필드를 height.u16 바이트로 (min/max 도 돌려줌). */
export function toU16(hf: Heightfield): { buf: ArrayBuffer; min: number; max: number } {
  let min = Infinity, max = -Infinity;
  for (const v of hf.heights) { if (v < min) min = v; if (v > max) max = v; }
  const buf = new ArrayBuffer(hf.heights.length * 2);
  const dv = new DataView(buf);
  hf.heights.forEach((v, k) => dv.setUint16(k * 2, Math.round(((v - min) / (max - min)) * 65535), true));
  return { buf, min, max };
}

export function validManifest(over: Partial<StageManifest> = {}): StageManifest {
  return {
    id: 'unit_stage',
    version: 0,
    terrain: {
      size: [128, 96], grid: [65, 49],
      height: { file: 'height.u16', min: -7, max: 30 },
      splat: 'splat.u8', mask: 'mask.u8',
      palette: { sand: '#d9b98a', dirt: '#a87b52', grass: '#8a9a5b', rock: '#8c7f74' },
      jitter: 0.3, seed: 7,
    },
    props: 'props.glb',
    sun: { dir: [-0.4, -1, -0.3], time: 'afternoon' },
    ...over,
  };
}
