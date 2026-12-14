import { Color, DirectionalLight, Fog, HemisphereLight, Vector3, type Scene } from 'three';
import type { StageManifest } from './stageManifest.ts';

/**
 * 단계 0 의 빛: 해 1개(그림자) + 반구광 + 안개. 툰 셰이딩·색 등급은 단계 1.
 * 시간 프리셋 두 개만 둔다 — 아름다움이 아니라 '바뀌는지'를 보는 용도.
 */
export interface TimePreset {
  sunColor: string;
  sunIntensity: number;
  /** null 이면 무대의 sun.dir */
  sunDir: [number, number, number] | null;
  sky: string;
  ground: string;
  hemiIntensity: number;
  fog: string;
  fogNear: number;
  fogFar: number;
}

export const TIME_PRESETS: Record<string, TimePreset> = {
  afternoon: {
    sunColor: '#fff4e0', sunIntensity: 2.4, sunDir: null,
    sky: '#bcd3ea', ground: '#b89870', hemiIntensity: 1.1,
    fog: '#cdd9e3', fogNear: 140, fogFar: 460,
  },
  dusk: {
    sunColor: '#ffb070', sunIntensity: 2.0, sunDir: [-0.85, -0.28, -0.35],
    sky: '#8f86b2', ground: '#6e4c3a', hemiIntensity: 0.75,
    fog: '#d8a184', fogNear: 110, fogFar: 420,
  },
};

export interface StageLights {
  sun: DirectionalLight;
  hemi: HemisphereLight;
  time: string;
  dispose(): void;
}

export function applyLighting(scene: Scene, manifest: StageManifest, time = manifest.sun.time): StageLights {
  const p = TIME_PRESETS[time] ?? TIME_PRESETS.afternoon;
  const resolved = TIME_PRESETS[time] ? time : 'afternoon';
  const dir = new Vector3(...(p.sunDir ?? manifest.sun.dir)).normalize();
  const half = Math.max(manifest.terrain.size[0], manifest.terrain.size[1]) * 0.6;

  const sun = new DirectionalLight(p.sunColor, p.sunIntensity);
  sun.position.copy(dir).multiplyScalar(-half * 2);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const cam = sun.shadow.camera;
  cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
  cam.near = 1; cam.far = half * 5;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.6;

  const hemi = new HemisphereLight(p.sky, p.ground, p.hemiIntensity);
  scene.add(sun, sun.target, hemi);
  scene.background = new Color(p.fog);
  scene.fog = new Fog(p.fog, p.fogNear, p.fogFar);

  return {
    sun, hemi, time: resolved,
    dispose() {
      sun.shadow.map?.dispose();
      sun.dispose();
      hemi.dispose();
      scene.remove(sun, sun.target, hemi);
      scene.fog = null;
      scene.background = null;
    },
  };
}
