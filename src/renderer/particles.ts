import * as THREE from 'three';
import { FX_PARAMS, fxRuntime } from './fx';

/** 빛기둥 판 세기: 켜짐(부드럽게) → 머묾 → 거둠 (순수, t = 켜진 뒤 초) */
export function shaftEnvelope(t: number): number {
  if (t < 0) return 0;
  if (t < SHAFT_IN) { const u = t / SHAFT_IN; return u * u * (3 - 2 * u); }
  if (t < SHAFT_IN + SHAFT_HOLD) return 1;
  const u = (t - SHAFT_IN - SHAFT_HOLD) / SHAFT_OUT;
  return u >= 1 ? 0 : 1 - u * u * (3 - 2 * u);
}

export const PARTICLE_EFFECTS = [
  'collapse_dust',
  'impact_dust',
  'embers',
  'trail_dust',
  'charge_dust',
  'fallen_haze',
  'glory_sparkles',
  'altar_smoke',
  'inferno_flame',
  'furnace_smoke',
  'rose_petals',
  'divine_beam_motes',
  'miracle_dew',
  'dissolve_sparks',
  'desert_dust',
  'stone_debris',
] as const;

export type ParticleEffectType = typeof PARTICLE_EFFECTS[number];

/** 장면 코드가 쓰는 별칭 → 실제 효과. 'fire_ember' 는 등록된 적 없는 이름이라 회색 기본 큐브로 나가던 것 (횃불 언약·호바·소돔) */
const EFFECT_ALIASES: Record<string, ParticleEffectType> = { fire_ember: 'embers' };

export function resolveEffect(effect: ParticleEffectType | string): ParticleEffectType {
  if (!effect) return 'impact_dust';
  return EFFECT_ALIASES[effect] ?? (effect as ParticleEffectType);
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  baseSize: number;
  r: number;
  g: number;
  b: number;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
}

const MAX_PARTICLES = 1000;

// ── 신성한 순간의 빛기둥 판·먼지 (docs/BOOK1_PLAN.md §11.2 P5-C) ──
// 점광원·그림자 없이 더하기 섞기 반투명 판 몇 장(위가 넓게 퍼짐) + 판 안을 천천히 떠도는 먼지 몇십 개. 1 드로우콜씩, 꺼져 있으면 그리지 않는다.
// fx_divine_presence 를 아껴 쓰는 원칙(§9.5)에 맞춰, 그 효과음과 짝지어 크게 뿌리는 divine_beam_motes(≥ DIVINE_SHAFT_MIN_MOTES)에서만 켠다.
/** 이만큼 이상 한 번에 뿌리는 divine_beam_motes 만 빛기둥 판을 켠다 (작은 성공 반짝임 12~14 개는 제외) */
export const DIVINE_SHAFT_MIN_MOTES = 16;
/** 빛기둥 판: 켜지는 시간 · 머무는 시간 · 거두는 시간 (초) */
export const SHAFT_IN = 1.2;
export const SHAFT_HOLD = 7;
export const SHAFT_OUT = 2.5;
const SHAFT_HEIGHT = 13;
/** 판마다 [가로 오프셋, 아래 폭, 기울기(rad), 불투명도] — 아래(땅)에서 모여 위로 부채꼴로 퍼진다 */
const SHAFT_PLANES: ReadonlyArray<readonly [number, number, number, number]> = [
  [-0.55, 1.5, 0.2, 0.2],
  [0.05, 2.4, 0.02, 0.14],
  [0.6, 1.2, -0.17, 0.2],
  [-0.15, 0.8, -0.07, 0.26],
];
const SHAFT_DUST = 36;
/** 먼지가 떠도는 범위 (판 아래쪽 반경·높이) */
const DUST_R = 1.4;
const DUST_H = 6.5;

/** 판 무늬: 가로는 가운데가 진하고 가장자리로 사라짐, 세로는 땅 쪽에서 살짝 페이드·위로 갈수록 진함 (한 번만 만든다) */
function shaftTexture(): THREE.DataTexture {
  const W = 16, H = 64;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const vk = Math.min(1, v / 0.1) * (0.4 + 0.6 * v) * (1 - Math.max(0, (v - 0.85) / 0.15) * 0.6);
    for (let x = 0; x < W; x++) {
      const u = Math.abs((x + 0.5) / W * 2 - 1);
      const hk = Math.pow(Math.max(0, 1 - u), 1.6);
      const o = (y * W + x) * 4;
      data[o] = 255; data[o + 1] = 255; data[o + 2] = 255;
      data[o + 3] = Math.round(255 * hk * vk);
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

interface Mote { ox: number; oy: number; oz: number; sp: number; ph: number }

export class ParticleManager {
  readonly group: THREE.Group;
  private instancedMesh: THREE.InstancedMesh;
  private particles: Particle[];
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  /** 빛기둥 판 묶음 (자리 = 땅 위 기둥 밑동) */
  private readonly shaft = new THREE.Group();
  private readonly shaftMats: THREE.MeshBasicMaterial[] = [];
  private readonly dustMesh: THREE.InstancedMesh;
  private readonly dustMat: THREE.MeshBasicMaterial;
  private readonly motes: Mote[] = [];
  /** 빛기둥이 켜진 뒤 지난 시간 (초, <0 = 꺼짐) */
  private shaftT = -1;
  private shaftClock = 0;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'particle_system';

    // 16-texel voxel look small cube
    const geo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    const mat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
    });

    this.instancedMesh = new THREE.InstancedMesh(geo, mat, MAX_PARTICLES);
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedMesh.count = 0;
    this.group.add(this.instancedMesh);

    // 빛기둥 판·먼지 (무대 전환에도 그대로 — 재질·지오메트리는 한 번만)
    const tex = shaftTexture();
    const planeGeo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    // 사다리꼴: 위 가장자리를 1.8 배로 벌려 하늘에서 쏟아지는 느낌 (빛기둥 entities/beam.ts 와 같은 방향)
    const pp = planeGeo.getAttribute('position');
    for (let i = 0; i < pp.count; i++) if (pp.getY(i) > 0.5) pp.setX(i, pp.getX(i) * 1.8);
    for (const [ox, w, tilt, op] of SHAFT_PLANES) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffe2a0, map: tex, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
      });
      mat.userData.op = op;
      const m = new THREE.Mesh(planeGeo, mat);
      m.position.set(ox, 0, -0.2);
      m.rotation.z = tilt;
      // 위가 넓게: 판 하나를 세로로 늘리고 가로는 아래 폭 그대로 (기울기로 부채꼴)
      m.scale.set(w, SHAFT_HEIGHT, 1);
      m.renderOrder = 2;
      this.shaftMats.push(mat);
      this.shaft.add(m);
    }
    this.dustMat = new THREE.MeshBasicMaterial({ color: 0xfff0c0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.dustMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), this.dustMat, SHAFT_DUST);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dustMesh.frustumCulled = false;
    for (let i = 0; i < SHAFT_DUST; i++) {
      // 결정적 배치 (QA 전후 비교가 같은 화면이 되게): 황금각 나선
      const a = i * 2.39996, r = DUST_R * Math.sqrt((i + 0.5) / SHAFT_DUST);
      this.motes.push({ ox: Math.cos(a) * r, oy: ((i * 0.618034) % 1) * DUST_H, oz: Math.sin(a) * r * 0.6, sp: 0.12 + ((i * 0.381966) % 1) * 0.2, ph: i * 1.7 });
    }
    this.shaft.add(this.dustMesh);
    this.shaft.visible = false;
    this.shaft.name = 'divine_shaft';
    this.group.add(this.shaft);

    this.particles = new Array(MAX_PARTICLES);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size: 1,
        baseSize: 1,
        r: 1,
        g: 1,
        b: 1,
        life: 0,
        maxLife: 1,
        gravity: 0,
        drag: 0.98,
      };
    }
  }

  /** 파티클 그룹 방출 */
  emit(
    effect: ParticleEffectType | string,
    x: number,
    y: number,
    z: number,
    amount = 16,
    customColor?: { r: number; g: number; b: number },
  ): void {
    const eff = resolveEffect(effect);
    let count = 0;
    // 부르심·천사처럼 fx_divine_presence 와 짝지어 크게 뿌리는 강림 입자: 기둥 밑동(뿌린 자리 4 유닛 아래, 땅 위)에 빛기둥 판을 켠다
    if (eff === 'divine_beam_motes' && amount >= DIVINE_SHAFT_MIN_MOTES) this.divineLight(x, Math.max(0, y - 4), z);

    for (let i = 0; i < MAX_PARTICLES && count < amount; i++) {
      const p = this.particles[i];
      if (p.active) continue;

      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.4;
      p.y = y + (Math.random() - 0.5) * 0.2;
      p.z = z + (Math.random() - 0.5) * 0.4;

      switch (eff) {
        case 'collapse_dust': {
          // 바벨탑 붕괴 대형 먼지구름
          const angle = Math.random() * Math.PI * 2;
          const speed = 0.8 + Math.random() * 2.2;
          p.vx = Math.cos(angle) * speed;
          p.vy = 0.5 + Math.random() * 2.0;
          p.vz = Math.sin(angle) * speed;
          p.baseSize = 1.4 + Math.random() * 1.8;
          p.size = p.baseSize;
          p.r = 0.72; p.g = 0.65; p.b = 0.54; // 벽돌 먼지 황토색
          p.life = 1.2 + Math.random() * 1.5;
          p.maxLife = p.life;
          p.gravity = -0.4;
          p.drag = 0.94;
          break;
        }

        case 'impact_dust': {
          // 우상 타격 파편 먼지
          const angle = Math.random() * Math.PI * 2;
          const speed = 1.2 + Math.random() * 2.4;
          p.vx = Math.cos(angle) * speed;
          p.vy = 1.0 + Math.random() * 2.0;
          p.vz = Math.sin(angle) * speed;
          p.baseSize = 0.8 + Math.random() * 0.8;
          p.size = p.baseSize;
          p.r = 0.85; p.g = 0.78; p.b = 0.68;
          p.life = 0.5 + Math.random() * 0.6;
          p.maxLife = p.life;
          p.gravity = -4.5;
          p.drag = 0.92;
          break;
        }

        case 'embers': {
          // 풀무불 & 소돔 유황 불씨
          p.vx = (Math.random() - 0.5) * 1.2;
          p.vy = 0.8 + Math.random() * 2.5; // 위로 상승
          p.vz = (Math.random() - 0.5) * 1.2;
          p.baseSize = 0.6 + Math.random() * 0.8;
          p.size = p.baseSize;
          p.r = 1.0; p.g = 0.35 + Math.random() * 0.45; p.b = 0.05; // 주황~황금 불꽃
          p.life = 1.0 + Math.random() * 1.2;
          p.maxLife = p.life;
          p.gravity = 0.3; // 부력으로 위로 가속
          p.drag = 0.96;
          break;
        }

        case 'trail_dust': {
          // 발걸음 모래 먼지
          p.vx = (Math.random() - 0.5) * 0.5;
          p.vy = 0.2 + Math.random() * 0.4;
          p.vz = (Math.random() - 0.5) * 0.5;
          p.baseSize = 0.5 + Math.random() * 0.5;
          p.size = p.baseSize;
          p.r = 0.8; p.g = 0.72; p.b = 0.6;
          p.life = 0.4 + Math.random() * 0.4;
          p.maxLife = p.life;
          p.gravity = -0.8;
          p.drag = 0.90;
          break;
        }

        case 'charge_dust': {
          // 싯딤 골짜기 전투 & 호바 기습 군중 돌격 먼지
          p.vx = (Math.random() - 0.5) * 1.8;
          p.vy = 0.4 + Math.random() * 1.2;
          p.vz = (Math.random() - 0.5) * 1.8;
          p.baseSize = 1.0 + Math.random() * 1.2;
          p.size = p.baseSize;
          p.r = 0.75; p.g = 0.68; p.b = 0.55;
          p.life = 0.8 + Math.random() * 0.8;
          p.maxLife = p.life;
          p.gravity = -0.5;
          p.drag = 0.94;
          break;
        }

        case 'fallen_haze': {
          // 전장 안개 & 지면 아지랑이
          p.vx = (Math.random() - 0.5) * 0.3;
          p.vy = 0.1 + Math.random() * 0.2;
          p.vz = (Math.random() - 0.5) * 0.3;
          p.baseSize = 1.5 + Math.random() * 1.5;
          p.size = p.baseSize;
          p.r = 0.6; p.g = 0.58; p.b = 0.55;
          p.life = 2.0 + Math.random() * 1.5;
          p.maxLife = p.life;
          p.gravity = 0;
          p.drag = 0.98;
          break;
        }

        case 'glory_sparkles': {
          // 뭇별 언약 & 모리아 영광의 구름 신성한 금빛 반짝임
          p.vx = (Math.random() - 0.5) * 0.8;
          p.vy = 0.3 + Math.random() * 1.2;
          p.vz = (Math.random() - 0.5) * 0.8;
          p.baseSize = 0.8 + Math.random() * 0.9;
          p.size = p.baseSize;
          p.r = 1.0; p.g = 0.88; p.b = 0.32; // 황금빛
          p.life = 1.2 + Math.random() * 1.0;
          p.maxLife = p.life;
          p.gravity = 0.1;
          p.drag = 0.96;
          break;
        }

        case 'altar_smoke': {
          // 세겜/벧엘/모리아 번제단 하늘로 오르는 연기
          p.vx = (Math.random() - 0.5) * 0.25;
          p.vy = 0.6 + Math.random() * 1.4; // 수직 상승
          p.vz = (Math.random() - 0.5) * 0.25;
          p.baseSize = 0.9 + Math.random() * 1.2;
          p.size = p.baseSize;
          p.r = 0.92; p.g = 0.92; p.b = 0.94; // 흰 연기
          p.life = 1.8 + Math.random() * 1.4;
          p.maxLife = p.life;
          p.gravity = 0.25;
          p.drag = 0.97;
          break;
        }

        case 'inferno_flame': {
          // 풀무불 거대 화염 분출
          p.vx = (Math.random() - 0.5) * 1.6;
          p.vy = 2.2 + Math.random() * 3.6;
          p.vz = (Math.random() - 0.5) * 1.6;
          p.baseSize = 1.1 + Math.random() * 1.4;
          p.size = p.baseSize;
          p.r = 1.0;
          p.g = 0.18 + Math.random() * 0.55;
          p.b = 0.02;
          p.life = 0.7 + Math.random() * 0.8;
          p.maxLife = p.life;
          p.gravity = 0.6;
          p.drag = 0.94;
          break;
        }

        case 'furnace_smoke': {
          // 풀무불 굴뚝 검은 그을음 연기
          p.vx = (Math.random() - 0.5) * 0.9 + 0.25;
          p.vy = 1.6 + Math.random() * 2.5;
          p.vz = (Math.random() - 0.5) * 0.9;
          p.baseSize = 1.4 + Math.random() * 1.8;
          p.size = p.baseSize;
          const shade = 0.16 + Math.random() * 0.22;
          p.r = shade; p.g = shade; p.b = shade * 1.1;
          p.life = 1.6 + Math.random() * 1.4;
          p.maxLife = p.life;
          p.gravity = 0.25;
          p.drag = 0.96;
          break;
        }

        case 'rose_petals': {
          // 기적의 장미꽃잎 흩날림
          p.vx = (Math.random() - 0.5) * 1.1;
          p.vy = -(0.35 + Math.random() * 0.7);
          p.vz = (Math.random() - 0.5) * 1.1;
          p.baseSize = 0.6 + Math.random() * 0.6;
          p.size = p.baseSize;
          if (Math.random() < 0.65) {
            p.r = 0.92; p.g = 0.12; p.b = 0.24; // 진홍빛 장미
          } else {
            p.r = 0.98; p.g = 0.75; p.b = 0.82; // 연분홍 장미
          }
          p.life = 2.2 + Math.random() * 1.6;
          p.maxLife = p.life;
          p.gravity = -0.12;
          p.drag = 0.93;
          break;
        }

        case 'divine_beam_motes': {
          // 하늘에서 강림하는 영광의 황금빛 입자
          p.vx = (Math.random() - 0.5) * 0.6;
          p.vy = -(1.2 + Math.random() * 2.2);
          p.vz = (Math.random() - 0.5) * 0.6;
          p.baseSize = 0.8 + Math.random() * 0.9;
          p.size = p.baseSize;
          p.r = 1.0; p.g = 0.92; p.b = 0.45;
          p.life = 1.2 + Math.random() * 1.0;
          p.maxLife = p.life;
          p.gravity = 0.05;
          p.drag = 0.96;
          break;
        }

        case 'miracle_dew': {
          // 화염을 식히는 서늘한 아침 이슬 물방울
          p.vx = (Math.random() - 0.5) * 1.4;
          p.vy = 0.3 + Math.random() * 0.9;
          p.vz = (Math.random() - 0.5) * 1.4;
          p.baseSize = 0.8 + Math.random() * 0.8;
          p.size = p.baseSize;
          p.r = 0.62; p.g = 0.90; p.b = 0.98;
          p.life = 1.4 + Math.random() * 1.0;
          p.maxLife = p.life;
          p.gravity = 0;
          p.drag = 0.95;
          break;
        }

        case 'dissolve_sparks': {
          // 결박 밧줄 소멸 황금 불꽃
          const a = Math.random() * Math.PI * 2;
          const sp = 2.0 + Math.random() * 3.0;
          p.vx = Math.cos(a) * sp;
          p.vy = 1.2 + Math.random() * 2.5;
          p.vz = Math.sin(a) * sp;
          p.baseSize = 0.7 + Math.random() * 0.6;
          p.size = p.baseSize;
          p.r = 1.0; p.g = 0.85; p.b = 0.2;
          p.life = 0.5 + Math.random() * 0.5;
          p.maxLife = p.life;
          p.gravity = -2.5;
          p.drag = 0.90;
          break;
        }

        case 'desert_dust': {
          // 고대 우르의 건조한 사막 모래 먼지 & 햇빛 아지랑이
          p.vx = 0.35 + Math.random() * 0.65;
          p.vy = 0.04 + (Math.random() - 0.45) * 0.12;
          p.vz = -0.15 + (Math.random() - 0.5) * 0.35;
          p.baseSize = 0.35 + Math.random() * 0.45;
          p.size = p.baseSize;
          p.r = 0.88; p.g = 0.76; p.b = 0.52; // 황금빛 따뜻한 사막 모래알
          p.life = 2.4 + Math.random() * 1.8;
          p.maxLife = p.life;
          p.gravity = -0.015;
          p.drag = 0.99;
          break;
        }

        case 'stone_debris': {
          // 우상 분쇄 시 사방으로 튕겨 나가는 고속 복셀 돌·점토 파편
          const angle = Math.random() * Math.PI * 2;
          const speed = 2.2 + Math.random() * 3.8;
          p.vx = Math.cos(angle) * speed;
          p.vy = 2.0 + Math.random() * 3.5;
          p.vz = Math.sin(angle) * speed;
          p.baseSize = 0.7 + Math.random() * 0.8;
          p.size = p.baseSize;
          const tone = Math.random();
          if (tone < 0.4) {
            p.r = 0.65; p.g = 0.42; p.b = 0.28; // 테라코타 점토 파편
          } else if (tone < 0.75) {
            p.r = 0.45; p.g = 0.42; p.b = 0.38; // 석재/흑요석 파편
          } else {
            p.r = 0.88; p.g = 0.74; p.b = 0.35; // 금도금/청동 파편
          }
          p.life = 0.85 + Math.random() * 0.65;
          p.maxLife = p.life;
          p.gravity = -9.8; // 강한 포물선 낙하
          p.drag = 0.94;
          break;
        }

        default: {
          p.vx = (Math.random() - 0.5) * 1.0;
          p.vy = 0.5 + Math.random() * 1.0;
          p.vz = (Math.random() - 0.5) * 1.0;
          p.baseSize = 0.8;
          p.size = 0.8;
          p.r = 0.8; p.g = 0.8; p.b = 0.8;
          p.life = 0.8;
          p.maxLife = 0.8;
          p.gravity = -1.0;
          p.drag = 0.95;
        }
      }

      if (customColor) {
        p.r = customColor.r;
        p.g = customColor.g;
        p.b = customColor.b;
      }

      count++;
    }
  }

  /**
   * 신성한 순간의 빛기둥 판·먼지를 (x, groundY, z) 밑동에 켠다. 이미 켜져 있으면 자리를 옮기고 머무는 시간을 다시 센다.
   * 효과 단계가 낮음·끔이면(FX_PARAMS.godRays) 아무것도 하지 않는다
   */
  divineLight(x: number, groundY: number, z: number): void {
    if (!FX_PARAMS[fxRuntime.level].godRays) return;
    this.shaft.position.set(x, groundY, z);
    // 켜지는 중·머무는 중이면 그 세기에서 이어 가고, 거두는 중·꺼짐이면 처음부터 켠다
    this.shaftT = this.shaftT >= 0 && this.shaftT < SHAFT_IN + SHAFT_HOLD ? Math.min(this.shaftT, SHAFT_IN) : 0;
    this.shaft.visible = true;
  }
  /** 빛기둥 판 세기 0~1 (꺼짐 = 0, QA·테스트용) */
  get divineStrength(): number { return this.shaftT < 0 ? 0 : shaftEnvelope(this.shaftT); }

  /** 빛기둥 판·먼지 한 걸음 (할당 없음) */
  private updateShaft(dt: number): void {
    if (this.shaftT < 0) return;
    if (!FX_PARAMS[fxRuntime.level].godRays) { this.shaftT = -1; this.shaft.visible = false; return; }
    this.shaftT += dt;
    this.shaftClock += dt;
    if (this.shaftT >= SHAFT_IN + SHAFT_HOLD + SHAFT_OUT) { this.shaftT = -1; this.shaft.visible = false; return; }
    const k = shaftEnvelope(this.shaftT);
    const t = this.shaftClock;
    for (let i = 0; i < this.shaftMats.length; i++) {
      const m = this.shaftMats[i];
      // 판마다 다른 박자로 아주 느리게 숨 쉰다
      m.opacity = (m.userData.op as number) * k * (0.85 + 0.15 * Math.sin(t * 0.9 + i * 1.9));
    }
    this.dustMat.opacity = 0.9 * k;
    for (let i = 0; i < SHAFT_DUST; i++) {
      const d = this.motes[i];
      // 떠오르다 위에서 다시 아래로 (빛 속에 머무는 먼지): 천천히 오르며 좌우로 흔들림, 반짝임은 크기로
      const y = (d.oy + t * d.sp) % DUST_H;
      const tw = 0.55 + 0.45 * Math.sin(t * 2.3 + d.ph);
      const edge = Math.min(1, y / 0.6, (DUST_H - y) / 1.2);
      this.dummy.position.set(d.ox * (0.55 + 0.45 * y / DUST_H) + Math.sin(t * 0.7 + d.ph) * 0.12, y, d.oz + Math.cos(t * 0.6 + d.ph) * 0.08);
      const s = tw * Math.max(0, edge);
      this.dummy.scale.set(s, s, s);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  /** 프레임 업데이트 (제로 힙 할당) */
  update(dt: number): void {
    this.updateShaft(dt);
    let activeCount = 0;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }

      p.vy += p.gravity * dt;
      p.vx *= p.drag;
      p.vy *= p.drag;
      p.vz *= p.drag;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      // 수명에 따라 크기 조절 (등장 시 확대, 후반에 축소)
      const prog = p.life / p.maxLife; // 1 -> 0
      p.size = p.baseSize * Math.sin(prog * Math.PI);

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.set(p.size, p.size, p.size);
      this.dummy.updateMatrix();

      this.instancedMesh.setMatrixAt(activeCount, this.dummy.matrix);

      this.color.setRGB(p.r, p.g, p.b);
      this.instancedMesh.setColorAt(activeCount, this.color);

      activeCount++;
    }

    this.instancedMesh.count = activeCount;
    if (activeCount > 0) {
      this.instancedMesh.instanceMatrix.needsUpdate = true;
      if (this.instancedMesh.instanceColor) {
        this.instancedMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** 모든 파티클 초기화 */
  clear(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles[i].active = false;
    }
    this.instancedMesh.count = 0;
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    this.shaftT = -1;
    this.shaft.visible = false;
  }

  dispose(): void {
    this.clear();
    const pm = this.shaftMats[0];
    if (pm) { pm.map?.dispose(); (this.shaft.children[0] as THREE.Mesh).geometry.dispose(); }
    for (const m of this.shaftMats) m.dispose();
    this.dustMat.dispose();
    this.dustMesh.geometry.dispose();
    this.instancedMesh.geometry.dispose();
    if (Array.isArray(this.instancedMesh.material)) {
      this.instancedMesh.material.forEach((m) => m.dispose());
    } else {
      this.instancedMesh.material.dispose();
    }
  }
}
