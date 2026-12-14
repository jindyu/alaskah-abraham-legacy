import { BufferAttribute, BufferGeometry } from 'three';
import { hash2 } from '../../core/rng.ts';
import { faceBrightness, rockFromSlope } from './terrainColor.ts';
import type { TerrainGrid } from './terrainGrid.ts';

/** 표본마다 RGBA 한 칸. 행 우선(j·nx + i), 지형과 같은 넓이를 덮는다 (해상도는 지형 격자와 달라도 된다). */
export interface ByteMap {
  nx: number;
  nz: number;
  data: Uint8Array;
}

export function byteMapFromBuffer(buf: ArrayBuffer, nx: number, nz: number, what: string): ByteMap {
  if (buf.byteLength !== nx * nz * 4) throw new Error(`${what}: expected ${nx * nz * 4} bytes, got ${buf.byteLength}`);
  return { nx, nz, data: new Uint8Array(buf) };
}

/** 표본 좌표(실수)에서 4채널을 쌍선형으로 읽어 out[0..3] 에 쓴다. */
export function sampleByteMap(m: ByteMap, fx: number, fz: number, out: Float32Array): void {
  fx = fx < 0 ? 0 : fx > m.nx - 1 ? m.nx - 1 : fx;
  fz = fz < 0 ? 0 : fz > m.nz - 1 ? m.nz - 1 : fz;
  const i0 = Math.min(Math.floor(fx), m.nx - 2);
  const j0 = Math.min(Math.floor(fz), m.nz - 2);
  const tx = fx - i0;
  const tz = fz - j0;
  const d = m.data;
  const k00 = (j0 * m.nx + i0) * 4;
  const k10 = k00 + 4;
  const k01 = k00 + m.nx * 4;
  const k11 = k01 + 4;
  for (let c = 0; c < 4; c++) {
    out[c] = (d[k00 + c] * (1 - tx) + d[k10 + c] * tx) * (1 - tz) + (d[k01 + c] * (1 - tx) + d[k11 + c] * tx) * tz;
  }
}

export const DEFAULT_CHUNK_CELLS = 32;

export interface TerrainChunkGeometry {
  geometry: BufferGeometry;
  /** 이 청크가 덮는 칸 범위 [i0, i1) × [j0, j1) */
  i0: number; j0: number; i1: number; j1: number;
}

const tri = new Int32Array(6);
const RAD2DEG = 180 / Math.PI;

/**
 * 지형을 청크 단위 메시로 만든다. 인덱스 없는 지오메트리, 면 법선(평면 셰이딩).
 * 면마다 같은 값: `color` = 명도 배율(회색), `rock` = 경사 바위 비율. 땅 색은 재질이 칠한다.
 */
export function buildTerrainChunks(grid: TerrainGrid, chunkCells = DEFAULT_CHUNK_CELLS): TerrainChunkGeometry[] {
  const cellsX = grid.nx - 1;
  const cellsZ = grid.nz - 1;
  const out: TerrainChunkGeometry[] = [];
  for (let cj = 0; cj < cellsZ; cj += chunkCells) {
    for (let ci = 0; ci < cellsX; ci += chunkCells) {
      const i1 = Math.min(ci + chunkCells, cellsX);
      const j1 = Math.min(cj + chunkCells, cellsZ);
      const faces = (i1 - ci) * (j1 - cj) * 2;
      const pos = new Float32Array(faces * 9);
      const nor = new Float32Array(faces * 9);
      const col = new Float32Array(faces * 9);
      const rock = new Float32Array(faces * 3);
      let f = 0;
      for (let j = cj; j < j1; j++) {
        for (let i = ci; i < i1; i++) {
          grid.cellTriangles(i, j, tri);
          for (let t = 0; t < 2; t++) {
            const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
            const ax = grid.vx[a], ay = grid.vy[a], az = grid.vz[a];
            const bx = grid.vx[b], by = grid.vy[b], bz = grid.vz[b];
            const cx = grid.vx[c], cy = grid.vy[c], cz = grid.vz[c];
            // 면 법선
            const ux = bx - ax, uy = by - ay, uz = bz - az;
            const vx = cx - ax, vy = cy - ay, vz = cz - az;
            let nx = uy * vz - uz * vy;
            let ny = uz * vx - ux * vz;
            let nz = ux * vy - uy * vx;
            const len = Math.hypot(nx, ny, nz) || 1;
            nx /= len; ny /= len; nz /= len;
            const slope = Math.acos(ny > 1 ? 1 : ny) * RAD2DEG;
            // 면 명도와 경사 바위
            const o = f * 9;
            const k = faceBrightness(hash2((j * cellsX + i) * 2 + t, 7, grid.seed + 77));
            const rt = rockFromSlope(slope);
            for (let v = 0; v < 3; v++) {
              col[o + v * 3] = k; col[o + v * 3 + 1] = k; col[o + v * 3 + 2] = k;
              rock[f * 3 + v] = rt;
            }
            pos[o] = ax; pos[o + 1] = ay; pos[o + 2] = az;
            pos[o + 3] = bx; pos[o + 4] = by; pos[o + 5] = bz;
            pos[o + 6] = cx; pos[o + 7] = cy; pos[o + 8] = cz;
            for (let v = 0; v < 3; v++) {
              nor[o + v * 3] = nx; nor[o + v * 3 + 1] = ny; nor[o + v * 3 + 2] = nz;
            }
            f++;
          }
        }
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setAttribute('normal', new BufferAttribute(nor, 3));
      g.setAttribute('color', new BufferAttribute(col, 3));
      g.setAttribute('rock', new BufferAttribute(rock, 1));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      out.push({ geometry: g, i0: ci, j0: cj, i1, j1 });
    }
  }
  return out;
}
