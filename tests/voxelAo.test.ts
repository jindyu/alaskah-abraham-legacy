import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VOXEL_AO, VoxelBuilder, isSharedMaterial, voxelConfig } from '../src/world/voxel';
import { StaticMerger, mergeConfig } from '../src/world/staticMerge';
import { Actor } from '../src/entities/actor';
import { Camel, Pigeon, Sheep } from '../src/entities/animals';
import { contactShadow, contactShadowMaterial, isContactShadow } from '../src/entities/contactShadow';

/** 정점 하나: 위치·법선·밝기(정점색 r / 기준색 r) */
interface V { p: THREE.Vector3; n: THREE.Vector3; k: number }
function verts(g: THREE.Object3D, baseR: number): V[] {
  const out: V[] = [];
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || isContactShadow(m)) return;
    const a = m.geometry.attributes;
    for (let i = 0; i < a.position.count; i++) {
      out.push({
        p: new THREE.Vector3().fromBufferAttribute(a.position as THREE.BufferAttribute, i),
        n: new THREE.Vector3().fromBufferAttribute(a.normal as THREE.BufferAttribute, i),
        k: a.color.getX(i) / baseR,
      });
    }
  });
  return out;
}
const BASE = 0xc0a080;
const baseR = new THREE.Color().setHex(BASE).r;
const opts = { ao: false, jitter: 0 } as const;

describe('정점 AO (VoxelBuilder 빌드 때 굽기)', () => {
  const prev = voxelConfig.vertexAo;
  afterEach(() => { voxelConfig.vertexAo = prev; });

  it('땅에 선 박스: 옆면 발치 정점은 어둡고 윗면·옆면 위 정점은 그대로다', () => {
    const b = new VoxelBuilder(1, false);
    b.box(0, 0, 0, 1, 1, 1, BASE, opts);
    const vs = verts(b.build(), baseR);
    const sideBottom = vs.filter((v) => Math.abs(v.n.y) < 0.5 && v.p.y < 0.01);
    const sideTop = vs.filter((v) => Math.abs(v.n.y) < 0.5 && v.p.y > 0.99);
    const top = vs.filter((v) => v.n.y > 0.5);
    expect(sideBottom.length).toBe(8);
    // 땅 쪽 옆 칸 + 대각 칸이 막혀 2 단계 (고전 복셀 AO 에서 땅 위 블록 발치와 같다)
    for (const v of sideBottom) expect(v.k).toBeCloseTo(1 - VOXEL_AO.strength * VOXEL_AO.curve[2], 4);
    for (const v of sideTop) expect(v.k).toBeCloseTo(1, 5);
    for (const v of top) expect(v.k).toBeCloseTo(1, 5);
  });

  it('바닥 판 위에 벽을 세우면 벽에 닿는 바닥 정점과 벽 발치가 어두워지고, 먼 바닥 정점은 그대로다', () => {
    const b = new VoxelBuilder(1, false);
    b.aoGround = false; // 빌더 안 박스끼리만
    b.box(0, 0, 0, 2, 0.2, 1, BASE, opts); // 판 x -1..1
    b.box(1.25, 0, 0, 0.5, 1.5, 1, BASE, opts); // 판 오른쪽 끝(x 1)에 붙은 벽 x 1..1.5
    const vs = verts(b.build(), baseR);
    const slabTop = vs.filter((v) => v.n.y > 0.5 && Math.abs(v.p.y - 0.2) < 1e-4 && v.p.x < 1.0001);
    const near = slabTop.filter((v) => v.p.x > 0.99), far = slabTop.filter((v) => v.p.x < -0.99);
    expect(near.length).toBe(2);
    for (const v of near) expect(v.k).toBeLessThan(0.9);
    for (const v of far) expect(v.k).toBeCloseTo(1, 5);
    // 벽의 서쪽(-x) 면: 판 높이(0.2) 아래 정점은 판에 막혀 어둡고, 꼭대기는 그대로
    const wallW = vs.filter((v) => v.n.x < -0.5 && Math.abs(v.p.x - 1) < 1e-4);
    for (const v of wallW) if (v.p.y < 0.01) expect(v.k).toBeLessThan(0.9); else if (v.p.y > 1.49) expect(v.k).toBeCloseTo(1, 5);
  });

  it('홀로 떠 있는 박스(aoGround 끔)는 하나도 안 어두워지고, vertexAo 를 끄면 땅 박스도 그대로다', () => {
    const a = new VoxelBuilder(1, false);
    a.aoGround = false;
    a.box(0, 2, 0, 1, 1, 1, BASE, opts);
    for (const v of verts(a.build(), baseR)) expect(v.k).toBeCloseTo(1, 5);
    voxelConfig.vertexAo = false;
    const b = new VoxelBuilder(1, false);
    b.box(0, 0, 0, 1, 1, 1, BASE, opts);
    for (const v of verts(b.build(), baseR)) expect(v.k).toBeCloseTo(1, 5);
  });

  it('물·불꽃 박스는 가리지도 받지도 않는다', () => {
    const b = new VoxelBuilder(1, false);
    b.aoGround = false;
    b.box(0, 0, 0, 2, 0.2, 1, BASE, opts);
    b.box(1.25, 0, 0, 0.5, 1.5, 1, BASE, { ...opts, tex: 'flame' });
    for (const v of verts(b.build(), baseR)) expect(v.k).toBeCloseTo(1, 5);
  });

  it('회전한 박스(at 변환)도 가림으로 친다', () => {
    const b = new VoxelBuilder(1, false);
    b.aoGround = false;
    b.box(0, 0, 0, 4, 0.2, 4, BASE, opts);
    // 판 가운데에 45° 돌린 기둥: 판 꼭짓점과는 멀어 영향이 없어야 하고, 기둥 옆면 발치는 판에 막혀 어둡다
    b.at(0, 0.2, 0, Math.PI / 4, () => b.box(0, 0, 0, 0.6, 1, 0.6, BASE, opts));
    const vs = verts(b.build(), baseR);
    const pillarFoot = vs.filter((v) => Math.abs(v.n.y) < 0.5 && Math.abs(v.p.y - 0.2) < 1e-4 && Math.hypot(v.p.x, v.p.z) < 0.5);
    expect(pillarFoot.length).toBe(8);
    for (const v of pillarFoot) expect(v.k).toBeLessThan(0.9);
    const slabCorners = vs.filter((v) => v.n.y > 0.5 && Math.abs(v.p.y - 0.2) < 1e-4 && Math.abs(v.p.x) > 1.99);
    for (const v of slabCorners) expect(v.k).toBeCloseTo(1, 5);
  });

  it('높은 벽은 발치에서 band 떨어진 곳에 정점 줄이 생겨, 어둠이 벽 전체로 번지지 않는다', () => {
    const b = new VoxelBuilder(1, false);
    b.box(0, 0, 0, 3, 3.6, 0.7, BASE, opts);
    const vs = verts(b.build(), baseR);
    const front = vs.filter((v) => v.n.z > 0.5);
    const foot = front.filter((v) => v.p.y < 1e-4), bandRow = front.filter((v) => Math.abs(v.p.y - VOXEL_AO.band) < 1e-4);
    expect(foot.length).toBeGreaterThan(0);
    expect(bandRow.length).toBeGreaterThan(0);
    for (const v of foot) expect(v.k).toBeLessThan(0.8);
    for (const v of bandRow) expect(v.k).toBeCloseTo(1, 5);
    // 옆으로 긴 발치는 고르게 어두우므로 가로로는 나누지 않는다: 앞면은 사각형 2개(정점 8)
    expect(front.length).toBe(8);
  });

  it('긴 들보 양끝이 벽에 묻혀도 가운데는 밝다 (끝이 같아도 변 가운데를 살펴 나눈다)', () => {
    const b = new VoxelBuilder(1, false);
    b.aoGround = false;
    b.box(-4, 0, 0, 1, 3, 1, BASE, opts);
    b.box(4, 0, 0, 1, 3, 1, BASE, opts);
    b.box(0, 2, 0, 8.6, 0.4, 0.4, BASE, opts); // 두 벽을 꿰뚫는 들보 (x -4.3..4.3)
    const vs = verts(b.build(), baseR);
    const mid = vs.filter((v) => v.n.y > 0.5 && Math.abs(v.p.y - 2.4) < 1e-4 && Math.abs(v.p.x) < 3);
    expect(mid.length).toBeGreaterThan(0);
    for (const v of mid) expect(v.k).toBeCloseTo(1, 5);
  });

  it('난간에 둘린 넓은 지붕은 가장자리만 어둡고 가운데는 밝다 (네 모서리가 같아도 통째로 어두워지지 않는다)', () => {
    const b = new VoxelBuilder(1, false);
    b.aoGround = false;
    b.box(0, 0, 0, 6, 0.3, 6, BASE, opts); // 지붕 판 (윗면 y 0.3)
    for (const [x, z, w, d] of [[0, -3.15, 6.6, 0.3], [0, 3.15, 6.6, 0.3], [-3.15, 0, 0.3, 6], [3.15, 0, 0.3, 6]]) b.box(x, 0, z, w, 0.8, d, BASE, opts);
    const top = verts(b.build(), baseR).filter((v) => v.n.y > 0.5 && Math.abs(v.p.y - 0.3) < 1e-4);
    const edge = top.filter((v) => Math.abs(v.p.x) > 2.99 || Math.abs(v.p.z) > 2.99);
    const inner = top.filter((v) => Math.abs(v.p.x) < 2.51 && Math.abs(v.p.z) < 2.51);
    expect(inner.length).toBeGreaterThan(0);
    for (const v of edge) expect(v.k).toBeLessThan(0.8);
    for (const v of inner) expect(v.k).toBeCloseTo(1, 5);
  });

  it('대각선을 다시 나눠도 삼각형 winding 은 법선과 같은 방향이고, 사각형은 정점 4·인덱스 6 규칙을 지킨다', () => {
    const build = (ao: boolean) => {
      voxelConfig.vertexAo = ao;
      const b = new VoxelBuilder(5, false);
      for (let i = 0; i < 6; i++) b.box(i * 0.7, 0, (i % 2) * 0.4, 0.6, 0.5 + i * 0.2, 0.6, BASE, opts);
      b.box(1, 0.5, 0, 3, 0.3, 0.5, BASE, opts);
      return b.build();
    };
    const count = (g: THREE.Group) => { let v = 0, i = 0; g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { v += m.geometry.attributes.position.count; i += m.geometry.index!.count; } }); return [v, i]; };
    const on = build(true);
    const [v1, i1] = count(on), [v0] = count(build(false));
    expect(v1 % 4).toBe(0);
    expect(i1).toBe((v1 / 4) * 6);
    expect(v1).toBeGreaterThanOrEqual(v0);
    expect(v1).toBeLessThan(v0 * 2); // 나누는 면은 일부뿐
    const a = new THREE.Vector3(), b2 = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), nn = new THREE.Vector3();
    let flipped = 0;
    on.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.attributes.position as THREE.BufferAttribute, nrm = m.geometry.attributes.normal as THREE.BufferAttribute, idx = m.geometry.index!;
      for (let t = 0; t < idx.count; t += 3) {
        const i0 = idx.getX(t);
        if (t % 6 === 0 && i0 % 4 === 1) flipped++;
        a.fromBufferAttribute(pos, i0); b2.fromBufferAttribute(pos, idx.getX(t + 1)); c.fromBufferAttribute(pos, idx.getX(t + 2));
        n.copy(b2).sub(a).cross(c.sub(a));
        expect(n.dot(nn.fromBufferAttribute(nrm, i0))).toBeGreaterThan(0);
      }
    });
    expect(flipped).toBeGreaterThan(0);
  });

  it('정적 병합(staticMerge)은 구운 AO 정점색을 그대로 옮긴다', () => {
    const root = new THREE.Group();
    const colorsOf = (o: THREE.Object3D) => { const s: number[] = []; o.traverse((x) => { const m = x as THREE.Mesh; if (m.isMesh) for (let i = 0; i < m.geometry.attributes.color.count; i++) s.push(Math.round(m.geometry.attributes.color.getX(i) * 1e5)); }); return s.sort((p, q) => p - q); };
    for (let i = 0; i < 4; i++) {
      const b = new VoxelBuilder(3, false);
      b.box(0, 0, 0, 1, 1, 1, BASE, opts);
      b.box(0.3, 1, 0, 0.4, 0.6, 0.4, BASE, opts);
      const g = b.build();
      g.position.set(i * 3, 0, 0);
      root.add(g);
    }
    const before = colorsOf(root);
    expect(new Set(before).size).toBeGreaterThan(1); // AO 로 정점색이 갈렸다
    const sm = new StaticMerger(root);
    for (let i = 0; i <= mergeConfig.observe; i++) sm.update();
    const mergedMeshes: THREE.Mesh[] = [];
    root.traverse((o) => { if (o.name === 'merged-static') mergedMeshes.push(o as THREE.Mesh); });
    expect(mergedMeshes.length).toBe(1);
    expect(colorsOf(mergedMeshes[0])).toEqual(before);
  });
});

describe('발밑 접촉 그림자 (entities)', () => {
  it('인물·짐승의 접촉 그림자는 지오메트리·재질을 모두 공유하고, 공유 재질(무대 해제 때 dispose 안 함)이며 그림자를 드리우지 않는다', () => {
    const shadows: THREE.Mesh[] = [];
    const collect = (o: THREE.Object3D) => o.traverse((x) => { if (isContactShadow(x)) shadows.push(x as THREE.Mesh); });
    const a1 = new Actor('t_ao_1', 'terah'), a2 = new Actor('t_ao_2', 'lot');
    collect(a1.root); collect(a2.root);
    collect(new Sheep().root); collect(new Camel(0, 0, true).root); collect(new Pigeon(0, 0).root);
    expect(shadows.length).toBe(5);
    const g0 = shadows[0].geometry, m0 = shadows[0].material;
    for (const s of shadows) {
      expect(s.geometry).toBe(g0);
      expect(s.material).toBe(m0);
      expect(s.castShadow).toBe(false);
    }
    expect(m0).toBe(contactShadowMaterial());
    expect(isSharedMaterial(m0 as THREE.Material)).toBe(true);
    expect((m0 as THREE.Material).transparent).toBe(true); // 정적 병합 대상이 아니다
  });

  it('쓰러진 자세에서는 숨고, 인물 dispose 가 공유 지오메트리를 버리지 않는다', () => {
    const a = new Actor('t_ao_3', 'terah');
    let shadow: THREE.Mesh | null = null;
    a.root.traverse((x) => { if (isContactShadow(x)) shadow = x as THREE.Mesh; });
    expect(shadow).toBeTruthy();
    a.setPose('fallen');
    expect(shadow!.visible).toBe(false);
    a.setPose('stand');
    expect(shadow!.visible).toBe(true);
    let disposed = 0;
    const g = shadow!.geometry;
    g.addEventListener('dispose', () => { disposed++; });
    a.dispose();
    expect(disposed).toBe(0);
  });

  it('꿇어앉은 낙타의 그림자는 root 가 내려간 만큼 올라가 땅(월드 y≈0)에 있다', () => {
    const c = new Camel(0, 0, true);
    let s: THREE.Mesh | null = null;
    c.root.traverse((x) => { if (isContactShadow(x)) s = x as THREE.Mesh; });
    c.root.updateMatrixWorld(true);
    const w = new THREE.Vector3().setFromMatrixPosition(s!.matrixWorld);
    expect(Math.abs(w.y)).toBeLessThan(0.05);
    const standing = new Camel(0, 0, false);
    expect(standing.root.position.y).toBe(0);
    expect(contactShadow(1).scale.x).toBe(1);
  });
});
