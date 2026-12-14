/**
 * 하이트필드: 규칙적인 높이 표본 격자.
 *
 * 좌표 규약 (three.js, Y 위):
 *   표본 (i, j) 의 위치 = (originX + i·dx, originZ + j·dz), i ∈ [0, nx), j ∈ [0, nz)
 *   지형은 원점 중심: originX = −sizeX/2, originZ = −sizeZ/2
 *   데이터 순서는 j 행 우선: index = j·nx + i
 * Blender(Z 위)에서는 three 의 z = −(Blender y) 이다 (glTF 내보내기 규약과 같음).
 */
export interface Heightfield {
  nx: number;
  nz: number;
  sizeX: number;
  sizeZ: number;
  originX: number;
  originZ: number;
  dx: number;
  dz: number;
  /** 미터 단위 높이, 길이 nx·nz */
  heights: Float32Array;
}

export function makeHeightfield(nx: number, nz: number, sizeX: number, sizeZ: number, heights: Float32Array): Heightfield {
  if (!(nx >= 2 && nz >= 2)) throw new Error(`heightfield: grid must be at least 2×2 (got ${nx}×${nz})`);
  if (heights.length !== nx * nz) throw new Error(`heightfield: expected ${nx * nz} samples, got ${heights.length}`);
  return {
    nx, nz, sizeX, sizeZ,
    originX: -sizeX / 2,
    originZ: -sizeZ / 2,
    dx: sizeX / (nx - 1),
    dz: sizeZ / (nz - 1),
    heights,
  };
}

/** 원시 16비트(리틀 엔디언) 높이를 min..max 미터로 펼친다. */
export function heightfieldFromU16(
  buf: ArrayBuffer, nx: number, nz: number, sizeX: number, sizeZ: number, minH: number, maxH: number,
): Heightfield {
  const n = nx * nz;
  if (buf.byteLength !== n * 2) throw new Error(`height.u16: expected ${n * 2} bytes, got ${buf.byteLength}`);
  const view = new DataView(buf);
  const heights = new Float32Array(n);
  const span = maxH - minH;
  for (let k = 0; k < n; k++) heights[k] = minH + (view.getUint16(k * 2, true) / 65535) * span;
  return makeHeightfield(nx, nz, sizeX, sizeZ, heights);
}

export function sampleAt(hf: Heightfield, i: number, j: number): number {
  return hf.heights[j * hf.nx + i];
}

/** 표본 격자 위의 쌍선형 보간 높이 (지형 메시와 정확히 같지는 않다 — 메시 일치는 TerrainGrid.heightAt). */
export function bilinearHeight(hf: Heightfield, x: number, z: number): number {
  let fx = (x - hf.originX) / hf.dx;
  let fz = (z - hf.originZ) / hf.dz;
  fx = fx < 0 ? 0 : fx > hf.nx - 1 ? hf.nx - 1 : fx;
  fz = fz < 0 ? 0 : fz > hf.nz - 1 ? hf.nz - 1 : fz;
  const i0 = Math.min(Math.floor(fx), hf.nx - 2);
  const j0 = Math.min(Math.floor(fz), hf.nz - 2);
  const tx = fx - i0;
  const tz = fz - j0;
  const h00 = sampleAt(hf, i0, j0);
  const h10 = sampleAt(hf, i0 + 1, j0);
  const h01 = sampleAt(hf, i0, j0 + 1);
  const h11 = sampleAt(hf, i0 + 1, j0 + 1);
  return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
}
