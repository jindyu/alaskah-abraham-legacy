import * as THREE from 'three';

/** 등불 점광원 풀 크기. 장면 광원 수가 늘 같아야 셰이더를 다시 컴파일하지 않는다 */
export const LAMP_POOL = 3;
/** 무대 하나에서 모아 두는 밤 불빛 자리 수 상한 */
const MAX_GLOW = 64;

export interface GameLights {
  sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; torchLight: THREE.PointLight;
  /** 밤에 주인공 둘레의 등잔·횃불(nightGlow 자리)을 실제로 비추는 따뜻한 점광원들 */
  lamps: THREE.PointLight[];
}

/** 횃불(풀무불·소돔) 색과 밤 보조광 색 — torchLight 하나를 무대에 따라 바꿔 쓴다 */
const TORCH_COLOR = 0xff6611;
const MOON_FILL_COLOR = 0xffd8b0;
const LAMP_COLOR = 0xffa24a;

/** 해(그림자 포함)·반구광·횃불 점광원·등불 풀을 만들어 장면에 단다 */
export function createLights(scene: THREE.Scene): GameLights {
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.2);
  sun.position.set(-8, 14, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  const shadowR = 22;
  Object.assign(sun.shadow.camera, { left: -shadowR, right: shadowR, top: shadowR, bottom: -shadowR, near: 1, far: 60 });
  const hemi = new THREE.HemisphereLight(0xcfe4f0, 0x8a6440, 1.1);
  const torchLight = new THREE.PointLight(TORCH_COLOR, 0, 16);
  scene.add(sun, sun.target, hemi, torchLight);
  const lamps: THREE.PointLight[] = [];
  for (let i = 0; i < LAMP_POOL; i++) {
    const l = new THREE.PointLight(LAMP_COLOR, 0, 8, 1.2);
    l.position.set(0, -50, 0);
    lamps.push(l);
    scene.add(l);
  }
  activeLights = { sun, hemi, torchLight, lamps };
  return activeLights;
}

/** 가장 최근에 만든 광원 묶음 (updateGameLights 가 쓴다) */
let activeLights: GameLights | null = null;

/** 횃불 깜박임 계단 (ms). 점광원 값이 바뀔 때마다 빛 받는 셰이더 프로그램마다 유니폼을 다시 올리므로(할당) 매 프레임 바꾸지 않는다 — 초당 12번 */
const TORCH_STEP_MS = 1000 / 12;

/** 횃불·화로 무대의 깜빡임 밝기 (그 밖의 무대는 0) */
export function torchIntensity(stageId: string | null | undefined, nowMs: number): number {
  if (stageId === 'ur_furnace' || stageId === 'sodom') {
    const t = Math.floor(nowMs / TORCH_STEP_MS) * TORCH_STEP_MS;
    return 1.8 + Math.sin(t * 0.015) * 0.35 + Math.cos(t * 0.031) * 0.2;
  }
  return 0;
}

/**
 * 밤 보조광 세기 (밤 보정 1 일 때): 주인공 앞(카메라 쪽) 가까이 둔 작고 따뜻한 빛 — 어두운 바탕에서 주인공이 읽히게.
 * 따뜻한 색이라 렌더러 밤 보정이 '불빛 받은 곳'으로 보고 남겨 둔다. 닿는 거리가 짧아 바닥에 등불 웅덩이처럼 퍼지지 않는다
 */
export const MOON_FILL_INTENSITY = 6;
/** 등불 점광원 하나의 세기 (밤 보정 1 일 때) */
export const LAMP_INTENSITY = 9;
/** 주인공에서 이만큼(유닛) 넘게 떨어진 불빛 자리는 풀에 넣지 않는다 */
const LAMP_REACH = 16;

// ── 밤 불빛 자리 (무대가 바뀔 때만 다시 모은다) ──
const glow = new Float32Array(MAX_GLOW * 3);
let glowN = 0;
let glowRoot: THREE.Object3D | null = null;
/** 고른 풀 자리 (불빛 번호) — 할당 없이 매 프레임 채운다 */
const pick = new Int32Array(LAMP_POOL);
const pickD = new Float32Array(LAMP_POOL);

const collectPoints = (o: THREE.Object3D): void => {
  if (!(o instanceof THREE.Points) || !o.userData.night) return;
  const pos = o.geometry.getAttribute('position');
  if (!pos) return;
  o.updateWorldMatrix(true, false);
  const e = o.matrixWorld.elements;
  for (let i = 0; i < pos.count && glowN < MAX_GLOW; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // 별(하늘 높이)은 빼고 땅 가까운 불빛만
    const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
    if (wy > 8) continue;
    glow[glowN * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
    glow[glowN * 3 + 1] = wy;
    glow[glowN * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    glowN++;
  }
};

/** 무대의 밤 불빛 자리(nightGlow Points)를 다시 모은다. 무대 root 가 바뀔 때만 훑는다 */
export function collectNightGlow(root: THREE.Object3D | null): number {
  if (root === glowRoot) return glowN;
  glowRoot = root;
  glowN = 0;
  if (root) root.traverse(collectPoints);
  return glowN;
}

/**
 * 매 프레임: 무대별 횃불(풀무불·소돔) 또는 밤 달빛 보조광, 그리고 주인공 가까운 밤 불빛 자리에 등불 점광원을 옮긴다 (할당 없음).
 * night: 대기의 밤 보정 세기 (scene.userData.night, atmosphere.ts)
 */
export function updateGameLights(
  stageId: string | null | undefined, stageRoot: THREE.Object3D | null,
  nowMs: number, px: number, pz: number, night: number,
): void {
  const lights = activeLights;
  if (!lights) return;
  const { torchLight, lamps } = lights;
  const torch = torchIntensity(stageId, nowMs);
  if (torch > 0) {
    torchLight.color.setHex(TORCH_COLOR);
    torchLight.intensity = torch;
    torchLight.distance = 16;
    torchLight.position.set(px, 2.0, pz);
  } else if (night > 0.05) {
    torchLight.color.setHex(MOON_FILL_COLOR);
    torchLight.intensity = MOON_FILL_INTENSITY * night;
    torchLight.distance = 4.0;
    torchLight.position.set(px, 1.8, pz + 1.4);
  } else {
    torchLight.intensity = 0;
  }

  collectNightGlow(stageRoot);
  for (let k = 0; k < LAMP_POOL; k++) { pick[k] = -1; pickD[k] = LAMP_REACH * LAMP_REACH; }
  if (night > 0.05) {
    // 가까운 순 LAMP_POOL 개 (삽입 정렬)
    for (let i = 0; i < glowN; i++) {
      const dx = glow[i * 3] - px, dz = glow[i * 3 + 2] - pz;
      const d = dx * dx + dz * dz;
      if (d >= pickD[LAMP_POOL - 1]) continue;
      let k = LAMP_POOL - 1;
      while (k > 0 && pickD[k - 1] > d) { pickD[k] = pickD[k - 1]; pick[k] = pick[k - 1]; k--; }
      pickD[k] = d; pick[k] = i;
    }
  }
  for (let k = 0; k < LAMP_POOL; k++) {
    const l = lamps[k];
    const i = pick[k];
    if (i < 0) { l.intensity = 0; continue; }
    // 멀어질수록 서서히 꺼져 풀이 다른 자리로 넘어갈 때 툭 끊기지 않게
    const fade = 1 - Math.sqrt(pickD[k]) / LAMP_REACH;
    const flicker = 1 + Math.sin(nowMs * 0.011 + i * 1.7) * 0.06 + Math.sin(nowMs * 0.027 + i * 0.9) * 0.04;
    l.intensity = LAMP_INTENSITY * night * Math.min(1, fade * 2) * flicker;
    l.position.set(glow[i * 3], glow[i * 3 + 1] + 0.2, glow[i * 3 + 2]);
  }
}
