/**
 * P5-C 대기·후처리 (docs/BOOK1_PLAN.md §11.2): 대기 원근(거리·높이 안개)·빛기둥 판과 먼지·팔레트 양자화.
 * 새 효과는 낮은 품질 단계에서 꺼지거나 가볍고, 빛기둥은 fx_divine_presence 와 짝지은 큰 강림 입자에서만 켜진다.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FX_LEVELS, FX_PARAMS, fxRuntime } from '../src/renderer/fx';
import { DIVINE_SHAFT_MIN_MOTES, ParticleManager, SHAFT_HOLD, SHAFT_IN, SHAFT_OUT, shaftEnvelope } from '../src/renderer/particles';
import { chapterTimePreset } from '../src/game/timeOfDay';
import { createAtmosphere, setChapterTime } from '../src/game/atmosphere';

type PR = typeof import('../src/renderer/pixelRenderer');
let R: PR;
beforeAll(async () => {
  const g = globalThis as { location?: { search: string } };
  if (!g.location) g.location = { search: '' };
  R = await import('../src/renderer/pixelRenderer');
});
afterEach(() => { fxRuntime.level = 'normal'; setChapterTime(null, ''); });

describe('효과 단계', () => {
  it('끔·낮음에서는 빛기둥 판과 양자화가 꺼지고, 대기 원근은 끔에서 없고 낮음에서 가볍다', () => {
    expect(FX_PARAMS.off.haze).toBe(0);
    expect(FX_PARAMS.low.haze).toBeGreaterThan(0);
    expect(FX_PARAMS.low.haze).toBeLessThan(FX_PARAMS.normal.haze);
    for (const l of ['off', 'low'] as const) {
      expect(FX_PARAMS[l].godRays).toBe(false);
      expect(FX_PARAMS[l].dither).toBe(0);
    }
    expect(FX_PARAMS.normal.godRays).toBe(true);
    for (const l of FX_LEVELS) expect(Number.isFinite(FX_PARAMS[l].haze)).toBe(true);
  });
});

describe('빛기둥 판 · 먼지', () => {
  it('세기: 켜짐 → 머묾(1) → 거둠 → 0', () => {
    expect(shaftEnvelope(-1)).toBe(0);
    expect(shaftEnvelope(0)).toBe(0);
    expect(shaftEnvelope(SHAFT_IN / 2)).toBeGreaterThan(0);
    expect(shaftEnvelope(SHAFT_IN / 2)).toBeLessThan(1);
    expect(shaftEnvelope(SHAFT_IN + SHAFT_HOLD / 2)).toBe(1);
    expect(shaftEnvelope(SHAFT_IN + SHAFT_HOLD + SHAFT_OUT / 2)).toBeGreaterThan(0);
    expect(shaftEnvelope(SHAFT_IN + SHAFT_HOLD + SHAFT_OUT + 0.01)).toBe(0);
  });

  it('큰 강림 입자(divine_beam_motes ≥ 16)에서만 켜지고, 작은 성공 반짝임에는 켜지지 않는다', () => {
    const pm = new ParticleManager();
    expect(pm.group.children[0]).toBeInstanceOf(THREE.InstancedMesh); // 입자 메시가 맨 앞 (기존 테스트·코드가 기대)
    pm.emit('divine_beam_motes', 0, 4, 0, DIVINE_SHAFT_MIN_MOTES - 2);
    pm.update(0.5);
    expect(pm.divineStrength).toBe(0);
    pm.emit('glory_sparkles', 0, 4, 0, 40);
    pm.update(0.5);
    expect(pm.divineStrength).toBe(0);
    pm.emit('divine_beam_motes', 2, 7, -3, 24);
    const shaft = pm.group.getObjectByName('divine_shaft')!;
    expect(shaft.visible).toBe(true);
    expect(shaft.position.y).toBeCloseTo(3); // 뿌린 자리 4 유닛 아래 = 기둥 밑동
    pm.update(SHAFT_IN + 1);
    expect(pm.divineStrength).toBe(1);
    // 머무는 동안 다시 부르면 이어서 머문다 (처음부터 다시 켜지며 깜박이지 않음)
    pm.emit('divine_beam_motes', 2, 7, -3, 24);
    pm.update(0.016);
    expect(pm.divineStrength).toBe(1);
    pm.update(SHAFT_HOLD + SHAFT_OUT + 1);
    expect(pm.divineStrength).toBe(0);
    expect(shaft.visible).toBe(false);
    pm.dispose();
  });

  it('효과 단계가 낮음이면 켜지지 않고, 켜진 중에 낮음으로 내려가면 바로 거둔다', () => {
    const pm = new ParticleManager();
    fxRuntime.level = 'low';
    pm.emit('divine_beam_motes', 0, 5, 0, 24);
    pm.update(1);
    expect(pm.divineStrength).toBe(0);
    fxRuntime.level = 'normal';
    pm.emit('divine_beam_motes', 0, 5, 0, 24);
    pm.update(1);
    expect(pm.divineStrength).toBeGreaterThan(0);
    fxRuntime.level = 'off';
    pm.update(0.016);
    expect(pm.divineStrength).toBe(0);
    pm.clear();
    pm.dispose();
  });
});

describe('시간층 프리셋 · 장 시간대와 연동', () => {
  it('양자화는 기본 꺼짐(전후 비교에서 개선 불분명 — ?dither 로 켬), 층별 단계 수는 전설이 가장 굵다; 대기 원근은 기억층이 가장 아득하다', () => {
    const { present, legend, memory } = R.PRESETS;
    for (const p of [present, legend, memory]) expect(p.quant).toBe(0);
    expect(legend.quantLevels).toBeLessThan(memory.quantLevels);
    expect(memory.quantLevels).toBeLessThan(present.quantLevels);
    expect(legend.quantLevels).toBeGreaterThanOrEqual(8);
    expect(memory.haze).toBeGreaterThan(present.haze);
    expect(legend.haze).toBeLessThan(present.haze);
    expect(R.HAZE_DEFAULTS.near).toBeLessThan(R.HAZE_DEFAULTS.far);
    expect(R.HAZE_DEFAULTS.max).toBeLessThanOrEqual(0.5); // 원경을 지우지 않고 옅게만
  });

  it('새벽 물안개는 원경을 더 옅게, 밤은 덜 — 대기가 scene.userData.haze 로 렌더러에 전한다', () => {
    expect(chapterTimePreset('dawn')!.haze!).toBeGreaterThan(chapterTimePreset('night')!.haze!);
    const scene = new THREE.Scene();
    const apply = createAtmosphere({ scene, sun: new THREE.DirectionalLight(), hemi: new THREE.HemisphereLight(), setMinimapLabel: () => {}, currentBook: () => 1 });
    apply('MESOPOTAMIA', 'ur_workshop');
    expect(scene.userData.haze).toBe(1);
    setChapterTime('dawn', 'ur_workshop');
    apply('MESOPOTAMIA', 'ur_workshop');
    expect(scene.userData.haze).toBeCloseTo(chapterTimePreset('dawn')!.haze!, 5);
    apply('SODOM_NEGEV', 'sodom');
    expect(scene.userData.haze).toBeGreaterThan(1);
  });
});
