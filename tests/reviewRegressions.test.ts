// 단계 0 교차 검토(Codex)에서 나온 지적을 재현하는 회귀 테스트.
import { BufferGeometry, Group, Mesh, MeshStandardMaterial, Object3D, Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { makeHeightfield } from '../src/world/terrain/heightfield.ts';
import { TerrainGrid } from '../src/world/terrain/terrainGrid.ts';
import { collectMarkers } from '../src/world/stage/markers.ts';
import { buildStage } from '../src/world/stage/stageLoader.ts';
import { testField, toU16, validManifest } from './helpers.ts';

describe('검토 지적 회귀', () => {
  it('#3 경계 좌표(Float32 반올림)에서도 heightAt 이 NaN 이 아니다', () => {
    const nx = 257, nz = 2;
    const hf = makeHeightfield(nx, nz, 0.7, 2, new Float32Array(nx * nz).fill(1.5));
    const g = new TerrainGrid(hf, 0, 1);
    expect(g.heightAt(0.35, 0)).toBeCloseTo(1.5);
    expect(g.heightAt(-0.35, 1)).toBeCloseTo(1.5);
    expect(g.heightAt(0.35, -1)).toBeCloseTo(1.5);
  });

  it('#4 GLTFLoader 가 이름을 바꿔도 원래 이름(userData.name)의 .001 을 잡는다', () => {
    const root = new Group();
    const o = new Object3D();
    o.name = 'spawn_player001'; // GLTFLoader 가 '.' 을 지운 이름
    Object.assign(o.userData, { marker: 1, name: 'spawn_player.001' });
    root.add(o);
    const { markers, errors } = collectMarkers(root);
    expect(markers).toEqual([]);
    expect(errors[0]).toMatch(/spawn_player\.001/);
  });

  it('#4 원래 이름이 맞으면 그 이름으로 마커를 만든다', () => {
    const root = new Group();
    const o = new Object3D();
    o.name = 'gate_babel_1'; // createUniqueName 이 붙인 접미사가 있다고 해도
    Object.assign(o.userData, { marker: 1, name: 'gate_babel' });
    root.add(o);
    const { markers } = collectMarkers(root);
    expect(markers[0].name).toBe('gate_babel');
    expect(markers[0].props).toEqual({});
  });

  it('#1 공유된 지오메트리·텍스처도 dispose 가 한 번만 불린다', () => {
    const hf = testField();
    const { buf, min, max } = toU16(hf);
    const m = validManifest();
    m.terrain.height.min = min;
    m.terrain.height.max = max;
    const props = new Group();
    const geo = new BufferGeometry();
    const tex = new Texture();
    const matA = new MeshStandardMaterial({ map: tex, emissiveMap: tex });
    const matB = new MeshStandardMaterial({ map: tex });
    props.add(new Mesh(geo, matA), new Mesh(geo, matB));
    const spawn = new Object3D();
    spawn.name = 'spawn_player';
    spawn.userData.marker = 1;
    props.add(spawn);
    const st = buildStage(m, { height: buf, splat: null, mask: null }, props);
    const geoSpy = vi.fn();
    const texSpy = vi.fn();
    geo.addEventListener('dispose', geoSpy);
    tex.addEventListener('dispose', texSpy);
    st.dispose();
    expect(geoSpy).toHaveBeenCalledTimes(1);
    expect(texSpy).toHaveBeenCalledTimes(1);
  });
});
