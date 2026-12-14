import { Group, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { collectMarkers, findMarker, isDuplicateSuffix, parseMarkerName } from '../src/world/stage/markers.ts';

const marker = (name: string, x = 0, extra: Record<string, unknown> = {}) => {
  const o = new Object3D();
  o.name = name;
  o.position.x = x;
  Object.assign(o.userData, { marker: 1 }, extra);
  return o;
};

describe('markers', () => {
  it('이름 규칙', () => {
    expect(parseMarkerName('spawn_player')).toEqual({ kind: 'spawn', id: 'player' });
    expect(parseMarkerName('cam_over_view2')).toEqual({ kind: 'cam', id: 'over_view2' });
    expect(parseMarkerName('light_sun')).toBeNull();
    expect(parseMarkerName('Spawn_player')).toBeNull();
    expect(parseMarkerName('spawn_')).toBeNull();
    expect(isDuplicateSuffix('spawn_player.001')).toBe(true);
    expect(isDuplicateSuffix('spawn_player')).toBe(false);
  });

  it('월드 좌표로 모으고 사용자 속성을 넘긴다', () => {
    const root = new Group();
    const parent = new Group();
    parent.position.x = 10;
    parent.add(marker('act_test', 2, { label: '시험' }));
    root.add(parent, marker('spawn_player', 1), new Object3D());
    const { markers, errors } = collectMarkers(root);
    expect(errors).toEqual([]);
    expect(markers.map((m) => m.name).sort()).toEqual(['act_test', 'spawn_player']);
    const act = findMarker(markers, 'act', 'test')!;
    expect(act.position.x).toBe(12);
    expect(act.props).toEqual({ label: '시험' });
  });

  it('표시만 있고 이름이 틀리거나 겹치면 오류', () => {
    const root = new Group();
    root.add(marker('door_1'), marker('gate_a'), marker('gate_a'));
    const { errors } = collectMarkers(root);
    expect(errors.length).toBe(2);
  });
});
