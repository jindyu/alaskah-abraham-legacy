import { addFoliageWind } from '../renderer/environmentWind';
import * as THREE from 'three';
import { Rng, hash2 } from '../core/rng';
import { GRAINED, TD, TexKey, getTexture, getRelief } from './textures';

export type TexSpec = TexKey | { top?: TexKey; side?: TexKey; bottom?: TexKey };

export interface BoxOpts {
  /** 추가 장식은 별도 해시로 색을 골라 기존 월드 난수 흐름을 유지한다. */
  variationSeed?: number;
  tex?: TexSpec;
  /** 박스마다 밝기 흔들기 폭 (0이면 팔레트 색 그대로) */
  jitter?: number;
  /** 지면 접촉 어둡게(가짜 AO). 정적 월드 기본값 true */
  ao?: boolean;
  /** 정점 AO 에서 이웃 면을 가리는 박스로 칠지 (기본: 물·빛나는 면이 아니면 true) */
  occlude?: boolean;
}

/** 런타임 설정 (QA 가 devHooks 로 끄고 켜 비교한다. 다음에 짓는 모델부터 적용) */
export const voxelConfig = { cullInterior: true, vertexAo: true };

/**
 * 정점 AO (5차 P5-B): build() 때 같은 빌더 안 박스들의 점유로 정점마다 막힘 0~3 단계를 구워 정점색에 곱한다
 * (모서리·접합부·땅에 닿은 발치가 어두워진다). 정점색만 바꾸므로 런타임 비용이 0 이라 품질 단계와 무관하게 항상 켠다.
 * 단계(고전 복셀 AO): 정점에 붙은 면 바깥 이웃 칸(한 변 reach) 중 두 옆(side1·side2)과 대각(corner)이 막혔나 — 두 옆이 다 막히거나
 * 정점 앞 칸이 막혔으면(다른 박스에 묻힘) 3, 아니면 막힌 수. aoGround 면 빌더 좌표 groundY 아래도 막힘(땅).
 * QA 전후 비교: voxelConfig.vertexAo=false 로 다음 무대를 지으면 예전 모습.
 */
export const VOXEL_AO = {
  /** 3 단계(가장 막힘)에서 어두워지는 비율 (정점색은 선형 색 공간) */
  strength: 0.7,
  /** 0~3 단계별 막힘 곡선 (×strength) */
  curve: [0, 0.55, 0.8, 1] as readonly number[],
  /** 이웃 칸 한 변 (월드 유닛, 4.8 텍셀): 면에서 반 칸(0.15) 위를 살피므로 그보다 얇게 덧댄 장식 판은 가리지 않는다 */
  reach: 0.3,
  /** 어둠이 사라지는 폭 (월드 유닛, 8 텍셀): 변이 splitMin 이상이고 그 방향으로 AO 가 달라지면 접합부에서 이만큼 떨어진 곳에 정점 줄을 더 넣는다 */
  band: 0.5,
  /** 이보다 짧은 변은 나누지 않는다 (정점 수 절약 — 작은 박스는 면 전체가 band 와 비슷하다) */
  splitMin: 1.2,
};
/** 가리지도 않고 AO 를 받지도 않는 텍스처 (물 셰이더·스스로 빛나는 면) */
const AO_SKIP = new Set<TexKey>(['water', 'glow', 'flame', 'skyWindow']);

interface Batch {
  pos: number[]; nrm: number[]; uv: number[]; col: number[]; idx: number[];
  /** 면(quad)마다 정점 AO 의 지면 높이 (NaN = 지면 없음). build() 의 AO 굽기에서만 쓰고 그 뒤 단계는 안 옮긴다 */
  gnd?: number[];
}

/** 정점 AO 가 보는 가림 박스: 로컬 중심·반폭과 빌더 좌표→로컬 역행렬 (null = 단위 행렬) */
interface OccBox { cx: number; cy: number; cz: number; hx: number; hy: number; hz: number; inv: Float64Array | null }
const OCC_CELL = 2;
const OCC_BIG = 4096;
const occKey = (ix: number, iy: number, iz: number) => ((ix + 2048) * 4096 + (iy + 2048)) * 4096 + (iz + 2048);

/** 가림 박스 공간 격자 (빌드 때 한 번 만들고 버린다) */
class OccGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly big: number[] = [];
  constructor(private readonly boxes: OccBox[], aabb: number[]) {
    for (let i = 0; i < boxes.length; i++) {
      const o = i * 6;
      const x0 = Math.floor(aabb[o] / OCC_CELL), x1 = Math.floor(aabb[o + 3] / OCC_CELL);
      const y0 = Math.floor(aabb[o + 1] / OCC_CELL), y1 = Math.floor(aabb[o + 4] / OCC_CELL);
      const z0 = Math.floor(aabb[o + 2] / OCC_CELL), z1 = Math.floor(aabb[o + 5] / OCC_CELL);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > OCC_BIG) { this.big.push(i); continue; }
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const k = occKey(x, y, z);
        let l = this.cells.get(k);
        if (!l) this.cells.set(k, l = []);
        l.push(i);
      }
    }
  }
  private inside(i: number, x: number, y: number, z: number): boolean {
    const b = this.boxes[i], m = b.inv;
    let lx = x, ly = y, lz = z;
    if (m) {
      lx = m[0] * x + m[4] * y + m[8] * z + m[12];
      ly = m[1] * x + m[5] * y + m[9] * z + m[13];
      lz = m[2] * x + m[6] * y + m[10] * z + m[14];
    }
    const e = 1e-4;
    return Math.abs(lx - b.cx) < b.hx - e && Math.abs(ly - b.cy) < b.hy - e && Math.abs(lz - b.cz) < b.hz - e;
  }
  /** 점이 가림 박스 안이거나 지면(gy) 아래인가 */
  solid(x: number, y: number, z: number, gy: number): boolean {
    if (y < gy - 1e-4) return true;
    const l = this.cells.get(occKey(Math.floor(x / OCC_CELL), Math.floor(y / OCC_CELL), Math.floor(z / OCC_CELL)));
    if (l) for (let k = 0; k < l.length; k++) if (this.inside(l[k], x, y, z)) return true;
    const big = this.big;
    for (let k = 0; k < big.length; k++) if (this.inside(big[k], x, y, z)) return true;
    return false;
  }
}

const E = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

const materials = new Map<TexKey, THREE.Material>();
/** 공유 캐시에 든 재질 (장 전환 시 dispose 하면 안 됨) — 조회가 O(1) 이도록 별도 Set */
const sharedMaterials = new Set<THREE.Material>();
/** 특정 텍스처 키의 재질을 교체 (물 셰이더, 발광 재질 등). 빌드 전에 등록해야 함 */
export function overrideMaterial(key: TexKey, mat: THREE.Material) {
  materials.set(key, mat);
  sharedMaterials.add(mat);
}
export function isSharedMaterial(mat: THREE.Material): boolean {
  return sharedMaterials.has(mat);
}
/** 무대 해제 때 dispose 하면 안 되는 공용 재질로 등록 (예: 인물·짐승 발밑 접촉 그림자). 투명 재질은 정적 병합 대상이 아니다 */
export function markSharedMaterial(mat: THREE.Material): void {
  sharedMaterials.add(mat);
}
export function materialFor(key: TexKey): THREE.Material {
  let m = materials.get(key);
  if (!m) {
    const cloth = key.startsWith('stripe') || key.startsWith('fabric') || key === 'reed';
    const relief = cloth || ['wood', 'stone', 'wetStone', 'plaster', 'brick', 'mudRoof', 'bark', 'metal'].includes(key);
    m = relief ? new THREE.MeshStandardMaterial({
      map: getTexture(key), vertexColors: true, metalness: key === 'metal' ? 0.45 : 0,
      roughness: key === 'metal' ? 0.48 : key === 'wetStone' ? 0.5 : cloth ? 1 : key === 'wood' ? 0.9 : 0.97,
      bumpMap: getRelief(key), bumpScale: cloth ? 0.008 : key === 'metal' ? 0.006 : key === 'wood' ? 0.018 : 0.024,
    }) : new THREE.MeshLambertMaterial({ map: getTexture(key), vertexColors: true });
    if (key === 'canopy' || key.startsWith('stripe') || key === 'leafVine') addFoliageWind(m);
    materials.set(key, m);
    sharedMaterials.add(m);
  }
  return m;
}

/**
 * 복셀 모델 빌더. 박스를 쌓아 텍스처별로 하나의 지오메트리로 병합한다.
 * box(cx, y, cz, w, h, d): x/z는 중심, y는 바닥 기준.
 * UV는 로컬 좌표 × TD 라서 모든 표면의 텍셀 크기가 같다.
 */
export class VoxelBuilder {
  private batches = new Map<TexKey, Batch>();
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];
  private readonly tmpColor = new THREE.Color();
  readonly rng: Rng;
  defaultAo: boolean;
  defaultJitter = 0.05;
  /** AO 기준 지면 높이 (언덕 위 소품용) */
  groundY = 0;
  /** build() 때 마주 붙은 안쪽 면을 뺄지 (dropCoincidentQuads). 모양은 안 바뀌고 삼각형만 준다. 기본값은 voxelConfig.cullInterior */
  cullInterior = voxelConfig.cullInterior;
  /** 정점 AO 를 구울지. 기본값은 voxelConfig.vertexAo (런타임 비용 0 이라 항상 켬) */
  vertexAo = voxelConfig.vertexAo;
  /** 정점 AO 에서 groundY 아래를 땅(가림)으로 칠지 — 발치·땅에 닿은 모서리. 관절 피벗이 원점인 인물·짐승 부위는 끈다 */
  aoGround = true;
  /** 정점 AO 가림 박스 (build() 때 쓰고 비운다) */
  private occ: OccBox[] = [];
  private occAabb: number[] = [];
  private occMat: THREE.Matrix4 | null = null;
  private occInv: Float64Array | null = null;

  constructor(seed = 1, isStatic = true) {
    this.rng = new Rng(seed);
    this.defaultAo = isStatic;
  }

  /** 위치/회전 변환 아래에서 fn 실행 */
  at(x: number, y: number, z: number, ry: number, fn: () => void, rx = 0, rz = 0, s = 1) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
      new THREE.Vector3(s, s, s),
    );
    this.stack.push(this.stack[this.stack.length - 1].clone().multiply(m));
    fn();
    this.stack.pop();
  }

  box(cx: number, y: number, cz: number, w: number, h: number, d: number, color: number, opts: BoxOpts = {}) {
    const mat = this.stack[this.stack.length - 1];
    const nmat = new THREE.Matrix3().getNormalMatrix(mat);
    const jitter = opts.jitter ?? this.defaultJitter;
    const ao = opts.ao ?? this.defaultAo;
    const base = this.tmpColor.setHex(color);
    const k = 1 + ((opts.variationSeed === undefined ? this.rng.next() : hash2(cx * 16, y * 16, opts.variationSeed)) - 0.5) * 2 * jitter;
    const warm = ((opts.variationSeed === undefined ? this.rng.next() : hash2(cz * 16, y * 16, opts.variationSeed + 1)) - 0.5) * jitter * 0.5;
    const cr = base.r * k * (1 + warm), cg = base.g * k, cb = base.b * k * (1 - warm);

    const min = [cx - w / 2, y, cz - d / 2];
    const max = [cx + w / 2, y + h, cz + d / 2];
    const size = [w, h, d];
    const spec = opts.tex ?? 'plain';
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    const gnd = this.aoGround ? this.groundY : NaN;
    if (this.vertexAo && (opts.occlude ?? !AO_SKIP.has(typeof spec === 'string' ? spec : spec.side ?? 'plain'))) this.addOccluder(mat, min, max);

    for (let axis = 0; axis < 3; axis++) {
      for (const sign of [1, -1]) {
        // 땅에 붙은 정적 박스의 바닥면은 안 보이므로 생략
        if (axis === 1 && sign === -1 && ao && y <= 0.001) continue;
        const tex: TexKey = typeof spec === 'string' ? spec
          : axis === 1 ? (sign > 0 ? spec.top : spec.bottom) ?? spec.side ?? 'plain'
          : spec.side ?? 'plain';
        const b = this.batch(tex);
        const texSize = getTexture(tex).image.width;
        let ai = (axis + 1) % 3, bi = (axis + 2) % 3;
        if (sign < 0) [ai, bi] = [bi, ai];
        // UV 축: 옆면은 (수평, y), 윗/아랫면은 (x, z)
        let uAxis = axis === 1 ? 0 : axis === 0 ? 2 : 0;
        let vAxis = axis === 1 ? 2 : 1;
        if (GRAINED.has(tex) && size[uAxis] > size[vAxis]) [uAxis, vAxis] = [vAxis, uAxis];

        const start = b.pos.length / 3;
        n.copy(E[axis]).multiplyScalar(sign).applyMatrix3(nmat).normalize();
        const corners: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
        for (const [ca, cb2] of corners) {
          const p = [0, 0, 0];
          p[axis] = sign > 0 ? max[axis] : min[axis];
          p[ai] = ca ? max[ai] : min[ai];
          p[bi] = cb2 ? max[bi] : min[bi];
          b.uv.push((p[uAxis] * TD) / texSize, (p[vAxis] * TD) / texSize);
          v.set(p[0], p[1], p[2]).applyMatrix4(mat);
          b.pos.push(v.x, v.y, v.z);
          b.nrm.push(n.x, n.y, n.z);
          let s = 1;
          if (ao) {
            // 수직면의 발치만 더 단단하게 접지. 지붕·바닥의 팔레트는 유지한다.
            const contact = axis === 1 ? 0.72 : 0.62;
            s = contact + (1 - contact) * THREE.MathUtils.smoothstep(v.y - this.groundY, 0, 0.55);
            // 떠 있는 소품·들보의 아랫면은 그늘져 보이게 (땅 가까운 아랫면은 위에서 이미 걸러짐)
            if (axis === 1 && sign < 0 && y > this.groundY + 0.05) s *= 0.62;
          }
          b.col.push(cr * s, cg * s, cb * s);
        }
        b.idx.push(start, start + 1, start + 2, start, start + 2, start + 3);
        b.gnd!.push(gnd);
      }
    }
  }

  /** 정점 AO 가림 박스 등록: 로컬 AABB + (변환이 있으면) 역행렬, 빌더 좌표 AABB 는 격자용 */
  private addOccluder(mat: THREE.Matrix4, min: number[], max: number[]): void {
    if (mat !== this.occMat) {
      this.occMat = mat;
      const e = mat.elements;
      const ident = e[0] === 1 && e[1] === 0 && e[2] === 0 && e[4] === 0 && e[5] === 1 && e[6] === 0 && e[8] === 0 && e[9] === 0 && e[10] === 1
        && e[12] === 0 && e[13] === 0 && e[14] === 0;
      this.occInv = ident ? null : Float64Array.from(mat.clone().invert().elements);
    }
    const inv = this.occInv;
    this.occ.push({
      cx: (min[0] + max[0]) / 2, cy: (min[1] + max[1]) / 2, cz: (min[2] + max[2]) / 2,
      hx: (max[0] - min[0]) / 2, hy: (max[1] - min[1]) / 2, hz: (max[2] - min[2]) / 2, inv,
    });
    const a = this.occAabb;
    if (!inv) { a.push(min[0], min[1], min[2], max[0], max[1], max[2]); return; }
    const e = mat.elements;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let c = 0; c < 8; c++) {
      const px = c & 1 ? max[0] : min[0], py = c & 2 ? max[1] : min[1], pz = c & 4 ? max[2] : min[2];
      const x = e[0] * px + e[4] * py + e[8] * pz + e[12], y = e[1] * px + e[5] * py + e[9] * pz + e[13], z = e[2] * px + e[6] * py + e[10] * pz + e[14];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    a.push(x0, y0, z0, x1, y1, z1);
  }

  /**
   * 정점 AO 굽기 (build 때 한 번, step 과 무관). 정점마다 면 바깥 이웃 칸(side1·side2·corner, 칸 한 변 reach)이 막혔는지 보고
   * 0~3 단계를 정해 정점색에 곱한다. 긴 변(splitMin 이상)을 따라 AO 가 달라지는 면만 접합부에서 band 떨어진 곳에 정점 줄을 더 넣어
   * 어둠이 큰 면 전체로 번지지 않게 한다 (사각형=정점 4·인덱스 6 규칙은 유지 → 안쪽 면 제거·타일 분할과 그대로 호환).
   * 대각선은 끝점 밝기가 더 비슷한 쪽으로 나눠 AO 가 한 삼각형에 비스듬히 번지지 않게 한다.
   */
  private bakeVertexAo(): void {
    const S = VOXEL_AO.strength, R = VOXEL_AO.reach, curve = VOXEL_AO.curve, band = VOXEL_AO.band, splitMin = VOXEL_AO.splitMin;
    if (!(S > 0) || !this.occ.length && !this.aoGround) return;
    const grid = new OccGrid(this.occ, this.occAabb);
    // 고전 복셀 AO 의 이웃 칸 중심: 칸 한 변 = reach. 면 위로 반 칸, 정점 바깥으로 반 칸, 옆 칸은 다른 변 쪽으로 반 칸 안쪽(면이 좁으면 면 가운데까지만)
    const H = R / 2;
    // 지금 보는 면의 상태 (bright() 가 읽는다)
    let ox = 0, oy = 0, oz = 0, ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0, nx = 0, ny = 0, nz = 0;
    let uax = 0, uay = 0, uaz = 0, ubx = 0, uby = 0, ubz = 0, ia = 0, ib = 0, gy = NaN;
    /** 면 위 (ta, tb) 지점의 밝기. sa·sb = 바깥(가까운 변) 쪽 부호 */
    const bright = (ta: number, tb: number, sa: number, sb: number): number => {
      const px = ox + ax * ta + bx * tb + nx, py = oy + ay * ta + by * tb + ny, pz = oz + az * ta + bz * tb + nz;
      const oa = sa * H, ob = sb * H, ja = sa * ia, jb = sb * ib;
      const s1 = grid.solid(px + uax * oa - ubx * jb, py + uay * oa - uby * jb, pz + uaz * oa - ubz * jb, gy);
      const s2 = grid.solid(px + ubx * ob - uax * ja, py + uby * ob - uay * ja, pz + ubz * ob - uaz * ja, gy);
      // 정점 바로 앞 칸(면 안쪽)이 막혔으면 정점이 다른 박스에 묻힌 것 — 겹쳐 쌓은 박스 접합부. 가장 어둡게
      const level = s1 && s2 || grid.solid(px - uax * ja - ubx * jb, py - uay * ja - uby * jb, pz - uaz * ja - ubz * jb, gy) ? 3
        : (s1 ? 1 : 0) + (s2 ? 1 : 0) + (grid.solid(px + uax * oa + ubx * ob, py + uay * oa + uby * ob, pz + uaz * oa + ubz * ob, gy) ? 1 : 0);
      return 1 - S * curve[level];
    };
    const E = 1e-6;
    const br = [1, 1, 1, 1];
    /** 면 가운데 줄 위 축 위치 t 의 밝기 (s = 바깥 쪽 부호) */
    const alongA = (t: number, s: number) => bright(t, 0.5, s, -1);
    const alongB = (t: number, s: number) => bright(0.5, t, -1, s);
    /**
     * 한 축을 따라 넣을 정점 줄 (0~1 위치). 변 가운데가 막혔으면(벽 발치·난간에 둘린 바닥·벽에 묻힌 들보) 가운데 줄을 따라 걸어
     * 처음 밝아지는 곳을 찾고 거기서 band 폭으로 사라지게, 모서리 하나만 어두우면(작은 이웃이 모서리에 닿음) 그 끝에서 band.
     */
    const cutsAlong = (out: number[], len: number, cornerLow: boolean, cornerHigh: boolean, along: (t: number, s: number) => number) => {
      if (len < splitMin) return;
      const step = H / len, bd = band / len;
      if (along(0, -1) < 1) {
        let t = step;
        while (t < 0.5 && along(t, -1) < 1) t += step;
        const d = Math.min(0.5, t - step);
        if (d > E) out.push(d);
        if (d + bd < 0.5) out.push(d + bd);
      } else if (cornerLow) out.push(bd);
      if (along(1, 1) < 1) {
        let t = 1 - step;
        while (t > 0.5 && along(t, 1) < 1) t -= step;
        const d = Math.max(0.5, t + step);
        if (d - bd > 0.5) out.push(d - bd);
        if (d < 1 - E) out.push(d);
      } else if (cornerHigh) out.push(1 - bd);
    };
    const ta: number[] = [], tb: number[] = [];
    for (const [key, b] of this.batches) {
      if (AO_SKIP.has(key) || !b.gnd) continue;
      const P = b.pos, N = b.nrm, U = b.uv, C = b.col, G = b.gnd;
      const quads = P.length / 12;
      const np: number[] = [], nn: number[] = [], nu: number[] = [], nc: number[] = [], ni: number[] = [], ng: number[] = [];
      /** 사각형 하나 내보내기: 정점 4개(원래 감는 순서)와 밝기, 대각선은 끝점 밝기가 더 비슷한 쪽 */
      const emit = (q: number, t: number[], gq: number) => {
        const s = np.length / 3;
        const o = q * 12, u = q * 8;
        for (let k = 0; k < 4; k++) {
          const fa = t[k * 3], fb = t[k * 3 + 1], k2 = t[k * 3 + 2];
          np.push(P[o] + ax * fa + bx * fb, P[o + 1] + ay * fa + by * fb, P[o + 2] + az * fa + bz * fb);
          nn.push(N[o], N[o + 1], N[o + 2]);
          nu.push(U[u] + (U[u + 2] - U[u]) * fa + (U[u + 6] - U[u]) * fb, U[u + 1] + (U[u + 3] - U[u + 1]) * fa + (U[u + 7] - U[u + 1]) * fb);
          // 바탕색은 네 모서리 색의 쌍선형 보간 (지면 접촉 ao 처럼 정점마다 다를 수 있다)
          for (let c = 0; c < 3; c++) {
            const c0 = C[q * 12 + c], c1 = C[q * 12 + 3 + c], c2 = C[q * 12 + 6 + c], c3 = C[q * 12 + 9 + c];
            nc.push(((c0 * (1 - fa) + c1 * fa) * (1 - fb) + (c3 * (1 - fa) + c2 * fa) * fb) * k2);
          }
        }
        if (Math.abs(t[5] - t[11]) < Math.abs(t[2] - t[8])) ni.push(s + 1, s + 2, s + 3, s + 1, s + 3, s);
        else ni.push(s, s + 1, s + 2, s, s + 2, s + 3);
        ng.push(gq);
      };
      const quad = [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
      for (let q = 0; q < quads; q++) {
        const o = q * 12;
        ox = P[o]; oy = P[o + 1]; oz = P[o + 2];
        ax = P[o + 3] - ox; ay = P[o + 4] - oy; az = P[o + 5] - oz;
        bx = P[o + 9] - ox; by = P[o + 10] - oy; bz = P[o + 11] - oz;
        const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
        quad[2] = quad[5] = quad[8] = quad[11] = 1;
        if (la < 1e-6 || lb < 1e-6) { emit(q, quad, G[q]); continue; }
        nx = N[o] * H; ny = N[o + 1] * H; nz = N[o + 2] * H;
        uax = ax / la; uay = ay / la; uaz = az / la;
        ubx = bx / lb; uby = by / lb; ubz = bz / lb;
        ia = Math.min(H, la / 2); ib = Math.min(H, lb / 2);
        gy = G[q];
        br[0] = bright(0, 0, -1, -1); br[1] = bright(1, 0, 1, -1); br[2] = bright(1, 1, 1, 1); br[3] = bright(0, 1, -1, 1);
        if (br[0] === 1 && br[1] === 1 && br[2] === 1 && br[3] === 1) { emit(q, quad, G[q]); continue; }
        // 긴 변을 따라 AO 가 달라지는 면만 정점 줄을 더 넣어, 어둠이 면 전체로 번지지 않고 접합부에서 band 폭 안에서만 사라지게 한다.
        // AO 가 고른 면·짧은 면은 그대로 (정점 수 절약)
        ta.length = 0; tb.length = 0; ta.push(0); tb.push(0);
        cutsAlong(ta, la, br[0] < br[1] - E || br[3] < br[2] - E, br[1] < br[0] - E || br[2] < br[3] - E, alongA);
        cutsAlong(tb, lb, br[0] < br[3] - E || br[1] < br[2] - E, br[3] < br[0] - E || br[2] < br[1] - E, alongB);
        ta.push(1); tb.push(1);
        // 가운데 0.5 근처에서 겹칠 수 있으니 정렬·중복 제거
        ta.sort((p, q2) => p - q2); tb.sort((p, q2) => p - q2);
        for (let i = ta.length - 1; i > 0; i--) if (ta[i] - ta[i - 1] < E) ta.splice(i, 1);
        for (let i = tb.length - 1; i > 0; i--) if (tb[i] - tb[i - 1] < E) tb.splice(i, 1);
        if (ta.length === 2 && tb.length === 2) {
          quad[2] = br[0]; quad[5] = br[1]; quad[8] = br[2]; quad[11] = br[3];
          emit(q, quad, G[q]);
          continue;
        }
        // 격자 정점 밝기 (모서리는 이미 구한 값)
        const nA = ta.length, nB = tb.length;
        const lv: number[] = new Array(nA * nB);
        for (let j = 0; j < nB; j++) for (let i = 0; i < nA; i++) {
          const fa = ta[i], fb = tb[j];
          const corner = (i === 0 || i === nA - 1) && (j === 0 || j === nB - 1);
          lv[j * nA + i] = corner ? br[(i ? (j ? 2 : 1) : (j ? 3 : 0))] : bright(fa, fb, fa < 0.5 ? -1 : 1, fb < 0.5 ? -1 : 1);
        }
        const sub = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
        for (let j = 0; j < nB - 1; j++) for (let i = 0; i < nA - 1; i++) {
          sub[0] = ta[i]; sub[1] = tb[j]; sub[2] = lv[j * nA + i];
          sub[3] = ta[i + 1]; sub[4] = tb[j]; sub[5] = lv[j * nA + i + 1];
          sub[6] = ta[i + 1]; sub[7] = tb[j + 1]; sub[8] = lv[(j + 1) * nA + i + 1];
          sub[9] = ta[i]; sub[10] = tb[j + 1]; sub[11] = lv[(j + 1) * nA + i];
          emit(q, sub, G[q]);
        }
      }
      b.pos = np; b.nrm = nn; b.uv = nu; b.col = nc; b.idx = ni; b.gnd = ng;
    }
  }

  private batch(key: TexKey): Batch {
    let b = this.batches.get(key);
    if (!b) {
      b = { pos: [], nrm: [], uv: [], col: [], idx: [], gnd: [] };
      this.batches.set(key, b);
    }
    return b;
  }

  /**
   * 텍스처별 메시를 Group 으로 돌려줌. 큰 배치(정점 CHUNK_MIN_VERTS 이상이고 면 중심의 XZ 범위가 CHUNK_TILE 이상)는
   * XZ 평면 CHUNK_TILE 격자 타일로 나눠 (타일 × 텍스처) 메시로 만듦 → three 의 frustum culling(본 패스·그림자 패스)이 먼 타일을 건너뜀.
   * 작은 소품은 예전처럼 텍스처당 메시 하나. 정점·인덱스·winding 은 그대로 옮기고 타일 안에서 인덱스를 다시 매김.
   */
  build(castShadow = true, receiveShadow = true): THREE.Group {
    const g = new THREE.Group();
    if (this.vertexAo) this.bakeVertexAo();
    this.occ = []; this.occAabb = []; this.occMat = null; this.occInv = null;
    for (const [key, b] of this.batches) {
      if (this.cullInterior) dropCoincidentQuads(b);
      for (const part of splitByTile(b)) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(part.pos, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(part.nrm, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(part.uv, 2));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(part.col, 3));
        geo.setIndex(part.idx);
        geo.computeBoundingSphere();
        const mesh = new THREE.Mesh(geo, materialFor(key));
        mesh.castShadow = castShadow;
        mesh.receiveShadow = receiveShadow;
        g.add(mesh);
      }
    }
    this.batches.clear();
    return g;
  }
}

/**
 * 같은 배치 안에서 서로 마주 붙은 면(위치·크기가 똑같고 법선이 반대인 두 사각형)을 둘 다 뺀다 — 쌓은 박스 사이의 안쪽 면이라 어디서도 안 보인다.
 * 사각형은 연속 4정점·6인덱스(box 가 이렇게 쌓음). 모서리 좌표를 1/4096 로 맞춰 비교하므로 정확히 맞닿은 면만 걸린다 (살짝 어긋난 면은 그대로 둠 → 보이는 모양은 안 바뀐다).
 * 빌드 때 한 번만 도는 코드 (step 과 무관).
 */
export function dropCoincidentQuads(b: Batch): number {
  const nv = b.pos.length / 3;
  if (nv < 8 || nv % 4 !== 0 || b.idx.length !== (nv / 4) * 6) return 0;
  const quads = nv / 4;
  const seen = new Map<string, number>();
  const dead = new Uint8Array(quads);
  let drop = 0;
  const Q = 4096;
  for (let q = 0; q < quads; q++) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < 4; k++) {
      const o = (q * 4 + k) * 3, x = b.pos[o], y = b.pos[o + 1], z = b.pos[o + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const key = `${Math.round(x0 * Q)},${Math.round(y0 * Q)},${Math.round(z0 * Q)},${Math.round(x1 * Q)},${Math.round(y1 * Q)},${Math.round(z1 * Q)}`;
    const other = seen.get(key);
    if (other !== undefined) {
      const a = other * 12, c = q * 12; // 첫 정점의 법선 (4정점 × 3)
      if (b.nrm[a] * b.nrm[c] + b.nrm[a + 1] * b.nrm[c + 1] + b.nrm[a + 2] * b.nrm[c + 2] < -0.99) {
        dead[q] = 1; dead[other] = 1; drop += 2;
        seen.delete(key);
        continue;
      }
    }
    seen.set(key, q);
  }
  if (!drop) return 0;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  let w = 0;
  for (let q = 0; q < quads; q++) {
    if (dead[q]) continue;
    for (let k = 0; k < 4; k++) {
      const v = q * 4 + k;
      pos.push(b.pos[v * 3], b.pos[v * 3 + 1], b.pos[v * 3 + 2]);
      nrm.push(b.nrm[v * 3], b.nrm[v * 3 + 1], b.nrm[v * 3 + 2]);
      uv.push(b.uv[v * 2], b.uv[v * 2 + 1]);
      col.push(b.col[v * 3], b.col[v * 3 + 1], b.col[v * 3 + 2]);
    }
    const base = q * 4, start = w * 4;
    for (let k = 0; k < 6; k++) idx.push(b.idx[q * 6 + k] - base + start);
    w++;
  }
  b.pos = pos; b.nrm = nrm; b.uv = uv; b.col = col; b.idx = idx;
  return drop;
}

/** 타일 분할 규칙 (docs/ARCHITECTURE.md 성능 예산 '타일 청크'): 타일 한 변(월드 유닛)과 분할을 시작하는 최소 정점 수 */
export const CHUNK_TILE = 20;
export const CHUNK_MIN_VERTS = 3000;

/** 배치를 면(quad: 연속 4정점·6인덱스) 중심의 XZ 타일로 나눔. 분할할 만큼 크지 않으면 [batch] 그대로 */
function splitByTile(b: Batch): Batch[] {
  const nv = b.pos.length / 3;
  if (nv < CHUNK_MIN_VERTS || nv % 4 !== 0 || b.idx.length !== (nv / 4) * 6) return [b];
  const quads = nv / 4;
  const cx = new Float64Array(quads), cz = new Float64Array(quads);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let q = 0; q < quads; q++) {
    let sx = 0, sz = 0;
    for (let k = 0; k < 4; k++) { sx += b.pos[(q * 4 + k) * 3]; sz += b.pos[(q * 4 + k) * 3 + 2]; }
    cx[q] = sx / 4; cz[q] = sz / 4;
    if (cx[q] < x0) x0 = cx[q];
    if (cx[q] > x1) x1 = cx[q];
    if (cz[q] < z0) z0 = cz[q];
    if (cz[q] > z1) z1 = cz[q];
  }
  if (x1 - x0 < CHUNK_TILE && z1 - z0 < CHUNK_TILE) return [b];
  const tiles = new Map<string, Batch>();
  for (let q = 0; q < quads; q++) {
    const key = `${Math.floor(cx[q] / CHUNK_TILE)},${Math.floor(cz[q] / CHUNK_TILE)}`;
    let t = tiles.get(key);
    if (!t) { t = { pos: [], nrm: [], uv: [], col: [], idx: [] }; tiles.set(key, t); }
    const base = q * 4, start = t.pos.length / 3;
    for (let k = 0; k < 4; k++) {
      const v = base + k;
      t.pos.push(b.pos[v * 3], b.pos[v * 3 + 1], b.pos[v * 3 + 2]);
      t.nrm.push(b.nrm[v * 3], b.nrm[v * 3 + 1], b.nrm[v * 3 + 2]);
      t.uv.push(b.uv[v * 2], b.uv[v * 2 + 1]);
      t.col.push(b.col[v * 3], b.col[v * 3 + 1], b.col[v * 3 + 2]);
    }
    for (let k = 0; k < 6; k++) t.idx.push(b.idx[q * 6 + k] - base + start);
  }
  return tiles.size > 1 ? [...tiles.values()] : [b];
}
