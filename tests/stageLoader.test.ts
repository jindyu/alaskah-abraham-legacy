import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { buildStage } from '../src/world/stage/stageLoader.ts';
import { testField, toU16, validManifest } from './helpers.ts';

function data() {
  const hf = testField();
  const { buf, min, max } = toU16(hf);
  const m = validManifest();
  m.terrain.height.min = min;
  m.terrain.height.max = max;
  const n = hf.nx * hf.nz;
  const splat = new Uint8Array(n * 4).fill(64);
  const mask = new Uint8Array(n * 4).fill(255);
  return { m, buffers: { height: buf, splat: splat.buffer, mask: mask.buffer } };
}

function props() {
  const g = new Group();
  g.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
  const s = new Object3D();
  s.name = 'spawn_player';
  s.userData.marker = 1;
  g.add(s);
  return g;
}

describe('buildStage', () => {
  it('지형 청크와 소품·마커를 짓는다', () => {
    const { m, buffers } = data();
    const st = buildStage(m, buffers, props());
    expect(st.stats.terrainTriangles).toBe(64 * 48 * 2);
    expect(st.root.getObjectByName('terrain')!.children.length).toBe(st.stats.chunks);
    expect(st.markers.map((x) => x.name)).toEqual(['spawn_player']);
    expect(Number.isFinite(st.grid.heightAt(0, 0))).toBe(true);
  });

  it('dispose 는 지오메트리·재질을 해제하고 두 번 불러도 안전', () => {
    const { m, buffers } = data();
    const st = buildStage(m, buffers, props());
    const spies: Array<ReturnType<typeof vi.fn>> = [];
    st.root.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh) { const s = vi.fn(); mesh.geometry.addEventListener('dispose', s); spies.push(s); }
    });
    st.dispose();
    st.dispose();
    expect(spies.length).toBeGreaterThan(1);
    for (const s of spies) expect(s).toHaveBeenCalledTimes(1);
  });

  it('높이 파일 크기가 틀리면 알린다', () => {
    const { m, buffers } = data();
    expect(() => buildStage(m, { ...buffers, height: new ArrayBuffer(8) }, null)).toThrow(/height\.u16/);
  });

  it('마커 이름이 틀리면 짓기를 거부', () => {
    const { m, buffers } = data();
    const p = props();
    const bad = new Object3D();
    bad.name = 'door_x';
    bad.userData.marker = 1;
    p.add(bad);
    expect(() => buildStage(m, buffers, p)).toThrow(/door_x/);
  });
});
