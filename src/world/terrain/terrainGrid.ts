import { hash2 } from '../../core/rng.ts';
import { bilinearHeight, type Heightfield } from './heightfield.ts';

/**
 * 흔든 삼각 격자. 지형 메시와 높이 조회가 같은 삼각형을 쓰도록 둘 다 여기서 정의한다.
 *
 * - 안쪽 정점은 XZ 로 칸의 ±jitter/2 안에서 시드 고정으로 흔든다 (가장자리 정점은 고정).
 *   jitter ≤ 0.5 이면 삼각형이 뒤집히지 않는다.
 * - 칸 (i, j) 의 대각선 방향은 (i + j) 홀짝으로 번갈아 바꾼다.
 * - 높이는 표본 높이 그대로 (정점이 움직여도 높이는 다시 표본하지 않는다).
 */
export class TerrainGrid {
  readonly hf: Heightfield;
  readonly jitter: number;
  readonly seed: number;
  readonly nx: number;
  readonly nz: number;
  /** 정점 X·Z (흔든 뒤), 높이 Y. 길이 nx·nz, index = j·nx + i */
  readonly vx: Float32Array;
  readonly vz: Float32Array;
  readonly vy: Float32Array;
  readonly triangleCount: number;

  constructor(hf: Heightfield, jitter: number, seed: number) {
    if (!(jitter >= 0 && jitter <= 0.5)) throw new Error(`terrain: jitter must be in [0, 0.5] (got ${jitter})`);
    this.hf = hf;
    this.jitter = jitter;
    this.seed = seed;
    const { nx, nz, originX, originZ, dx, dz } = hf;
    this.nx = nx;
    this.nz = nz;
    const n = nx * nz;
    this.vx = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.vy = hf.heights;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        let x = originX + i * dx;
        let z = originZ + j * dz;
        if (i > 0 && i < nx - 1 && j > 0 && j < nz - 1 && jitter > 0) {
          x += (hash2(i, j, seed) - 0.5) * jitter * dx;
          z += (hash2(i, j, seed + 1013) - 0.5) * jitter * dz;
        }
        this.vx[k] = x;
        this.vz[k] = z;
      }
    }
    this.triangleCount = (nx - 1) * (nz - 1) * 2;
  }

  /**
   * 칸 (i, j) 의 삼각형 두 개를 정점 번호로 out[0..5] 에 쓴다. 위에서 볼 때 반시계(앞면이 +Y).
   */
  cellTriangles(i: number, j: number, out: Int32Array | number[]): void {
    const nx = this.nx;
    const a = j * nx + i;
    const b = a + 1;
    const c = a + nx;
    const d = c + 1;
    if (((i + j) & 1) === 0) {
      out[0] = a; out[1] = c; out[2] = b;
      out[3] = b; out[4] = c; out[5] = d;
    } else {
      out[0] = a; out[1] = c; out[2] = d;
      out[3] = a; out[4] = d; out[5] = b;
    }
  }

  /**
   * (x, z) 에서 지형 메시의 높이. 메시 삼각형과 정확히 같은 값을 돌려준다.
   * 범위 밖은 가장자리로 붙인다. 할당하지 않는다.
   */
  heightAt(x: number, z: number): number {
    const hf = this.hf;
    // 가장자리는 흔들지 않으므로 메시의 실제 경계 = 저장된(Float32) 가장자리 정점 좌표.
    // 배정밀도 경계(originX + sizeX)로 자르면 Float32 반올림만큼 메시 밖으로 나갈 수 있다.
    const minX = this.vx[0];
    const maxX = this.vx[this.nx - 1];
    const minZ = this.vz[0];
    const maxZ = this.vz[(this.nz - 1) * this.nx];
    x = x < minX ? minX : x > maxX ? maxX : x;
    z = z < minZ ? minZ : z > maxZ ? maxZ : z;
    const ci = Math.min(Math.floor((x - hf.originX) / hf.dx), this.nx - 2);
    const cj = Math.min(Math.floor((z - hf.originZ) / hf.dz), this.nz - 2);
    // 가운데 칸부터, 그다음 이웃 8칸 (흔든 정점 때문에 점이 이웃 칸 삼각형에 있을 수 있다)
    for (let ring = 0; ring < 9; ring++) {
      const di = ring === 0 ? 0 : RING_DI[ring - 1];
      const dj = ring === 0 ? 0 : RING_DJ[ring - 1];
      const i = ci + di;
      const j = cj + dj;
      if (i < 0 || j < 0 || i > this.nx - 2 || j > this.nz - 2) continue;
      this.cellTriangles(i, j, TRI);
      for (let t = 0; t < 2; t++) {
        const h = this.triHeight(TRI[t * 3], TRI[t * 3 + 1], TRI[t * 3 + 2], x, z);
        if (h === h) return h; // NaN 이 아니면 안에 있다
      }
    }
    // 수치 오차로 어느 삼각형에도 안 들면(이론상 없어야 함) 표본 격자의 쌍선형 값으로 대신한다
    return bilinearHeight(hf, x, z);
  }

  /** 삼각형 안이면 보간 높이, 밖이면 NaN. */
  private triHeight(p0: number, p1: number, p2: number, x: number, z: number): number {
    const x0 = this.vx[p0], z0 = this.vz[p0];
    const x1 = this.vx[p1], z1 = this.vz[p1];
    const x2 = this.vx[p2], z2 = this.vz[p2];
    const det = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
    const w0 = ((z1 - z2) * (x - x2) + (x2 - x1) * (z - z2)) / det;
    const w1 = ((z2 - z0) * (x - x2) + (x0 - x2) * (z - z2)) / det;
    const w2 = 1 - w0 - w1;
    const eps = -1e-6;
    if (w0 < eps || w1 < eps || w2 < eps) return NaN;
    return w0 * this.vy[p0] + w1 * this.vy[p1] + w2 * this.vy[p2];
  }
}

const RING_DI = [1, -1, 0, 0, 1, 1, -1, -1];
const RING_DJ = [0, 0, 1, -1, 1, -1, 1, -1];
const TRI = new Int32Array(6);
