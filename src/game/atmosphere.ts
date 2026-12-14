import * as THREE from 'three';
import { PAL, PAL_REGION } from '../world/palette';
import type { StageId } from '../world/stageManager';
import { chapterTimePreset, timeOfDayFor, type ChapterTime } from './timeOfDay';

/** 미니맵 좌하단 지명 라벨 (스테이지별 짧은 이름) */
export const MINIMAP_LABELS: Record<StageId, string> = {
  ur_workshop: '우르',
  ur_palace: '우르 왕궁',
  ur_furnace: '풀무불',
  haran: '하란',
  shechem_bethel: '세겜·벧엘',
  egypt: '애굽',
  siddim_hobah: '싯딤',
  mamre: '마므레',
  sodom: '소돔',
  beersheba: '브엘세바',
  moriah: '모리아',
  hebron_machpelah: '막벨라',
  nahor_well: '나홀',
  esau_camp: '에서 진영',
  abraham_tent: '아브라함의 장막',
  esau_field: '들판',
};

export type Region = 'MESOPOTAMIA' | 'CANAAN' | 'EGYPT' | 'SODOM_NEGEV';

export interface AtmosphereDeps {
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  setMinimapLabel: (name: string) => void;
  /** 지금 권 (시간대 프리셋 선택용) */
  currentBook: () => number;
}

/** 대기 목표값 (모듈 버퍼 — 무대를 불러올 때·시간대를 바꿀 때만 채운다) */
interface AtmoValues {
  sky: THREE.Color; sun: THREE.Color; sunI: number; hemi: THREE.Color; hemiG: THREE.Color; hemiI: number;
  pos: THREE.Vector3; fog: THREE.Color; fogD: number;
  /** 밤 색 보정 세기 0~1 (scene.userData.night 로 렌더러·등불 풀에 전한다) */
  night: number;
  /** 대기 원근 배율 (scene.userData.haze 로 렌더러에 전한다, 1 = 기본) */
  haze: number;
}
function makeValues(): AtmoValues {
  return { sky: new THREE.Color(), sun: new THREE.Color(), sunI: 0, hemi: new THREE.Color(), hemiG: new THREE.Color(), hemiI: 0, pos: new THREE.Vector3(), fog: new THREE.Color(), fogD: 0, night: 0, haze: 1 };
}
const TGT = makeValues();
const SRC = makeValues();

/**
 * 장의 시간대 (1권: 장 명세의 stageVariant). stageId 무대에서만 덧입힌다 —
 * 같은 장 안의 다른 무대(8장 장막 막간 등)는 그 무대 고유 조명을 쓴다.
 */
let chapterTime: { time: ChapterTime; stageId: string } | null = null;

/** 지금 대기를 받는 장면 (가장 최근에 만든 createAtmosphere) */
let active: { deps: AtmosphereDeps; region: Region | null; stageId: StageId | null; fadeId: ReturnType<typeof setInterval> | null } | null = null;

/** 장을 불러올 때 장 흐름이 부른다 (무대를 세우기 전). time=null 이면 무대 기본 조명 */
export function setChapterTime(time: ChapterTime | null, stageId: string): void {
  chapterTime = time ? { time, stageId } : null;
}

/** 이 무대에 덧입힐 장 시간대 (없으면 null) */
export function chapterTimeFor(stageId: string): ChapterTime | null {
  return chapterTime && chapterTime.stageId === stageId ? chapterTime.time : null;
}

/**
 * 장 안에서 시간대를 바꾼다 (예: 5장 결과 장면의 새벽 디졸브 → setChapterTimeOfDay('morning', 2),
 * 4장 응시마다 setChapterTimeOfDay(ch4GazeTime(n), 2.5) — 저녁 → 밤 → 새벽).
 * 지금 무대에 fadeSec 동안 하늘·빛·안개·밤 보정을 옮긴다 (0 = 바로). 같은 장에서 무대를 다시 불러와도 바뀐 시간대가 남는다.
 * 무대를 세운 뒤에 불러야 한다 (그 전이면 다음에 세우는 무대에 입혀진다).
 */
export function setChapterTimeOfDay(time: ChapterTime, fadeSec = 0): void {
  const a = active;
  if (!a || !a.region || !a.stageId) {
    if (chapterTime) chapterTime.time = time;
    return;
  }
  chapterTime = { time, stageId: a.stageId };
  applyTo(a, a.region, a.stageId, fadeSec);
}

function fillTarget(book: number, region: Region, stageId: StageId): void {
  const t = TGT;
  t.fogD = 0;
  t.night = 0;
  t.haze = 1;
  t.pos.set(-8, 14, 6); // 기본 태양 방향
  switch (region) {
    case 'MESOPOTAMIA':
      t.sky.setHex(PAL.skyGrad[0]); // 0x8cc8e8 따뜻하고 청명한 푸른 하늘
      t.sun.setHex(0xfff6e4); t.sunI = 2.4;
      t.hemi.setHex(0xfff8f0); t.hemiG.setHex(0x8a6440); t.hemiI = 1.3;
      break;
    case 'CANAAN':
      t.sky.setHex(PAL_REGION.CANAAN.sky[1]);
      t.sun.setHex(0xfff2d8); t.sunI = 2.4;
      t.hemi.setHex(0xcfe4f0); t.hemiG.setHex(0x6f874e); t.hemiI = 1.3;
      break;
    case 'EGYPT':
      t.sky.setHex(PAL_REGION.EGYPT.sky[1]);
      t.sun.setHex(0xfff8e0); t.sunI = 2.6;
      t.hemi.setHex(0x8ec8e0); t.hemiG.setHex(0xd8b472); t.hemiI = 1.3;
      break;
    case 'SODOM_NEGEV':
      if (stageId === 'sodom') {
        // 소돔: 주황 불빛 + 보랏빛 그림자·하늘로 색을 분리해 한 색조로 뭉개지지 않게 한다 (유황불 붉은 안개)
        t.sky.setHex(0x3c2048);
        t.fog.setHex(0x58406a); t.fogD = 0.006;
        t.haze = 1.3; // 유황 연기에 원경이 묻힌다
        t.sun.setHex(0xffa860); t.sunI = 2.5;
        t.hemi.setHex(0xa8b0ec); t.hemiG.setHex(0x6a4a5c); t.hemiI = 1.6;
      } else {
        // 브엘세바 & 모리아: 메마른 광야 & 장엄한 산지
        t.sky.setHex(0xa67450);
        t.sun.setHex(0xffe8c0); t.sunI = 2.4;
        t.hemi.setHex(0xe8d0b0); t.hemiG.setHex(0x9a7452); t.hemiI = 1.3;
      }
      break;
  }

  // 1권 새 무대: 장막은 깊은 밤(화로 키라이트), 들판은 해 질 녘 보랏빛
  if (stageId === 'abraham_tent') {
    t.sky.setHex(0x0e1230);
    t.sun.setHex(0x6a78b8); t.sunI = 0.5;
    t.hemi.setHex(0x7a88c4); t.hemiG.setHex(0x3a3048); t.hemiI = 1.35;
    t.night = 0.5; // 장막 밖은 차가운 밤, 화로 빛은 렌더러가 보호해 따뜻하게 남는다
  } else if (stageId === 'esau_field') {
    t.sky.setHex(0x5a4678);
    t.sun.setHex(0xff9a60); t.sunI = 1.2;
    t.hemi.setHex(0x9a88c0); t.hemiG.setHex(0x4a3a40); t.hemiI = 1.1;
    t.night = 0.2;
  }

  // 책·무대별 시간대 보정: 같은 무대도 책마다 하늘·조명·그림자 방향이 달라진다
  const tod = timeOfDayFor(book, stageId);
  if (tod) {
    if (tod.sky !== undefined) t.sky.setHex(tod.sky);
    t.sun.setHex(tod.sunColor); t.sunI = tod.sunIntensity;
    t.hemi.setHex(tod.hemiColor); t.hemiG.setHex(tod.hemiGround); t.hemiI = tod.hemiIntensity;
    t.pos.set(tod.sunPos[0], tod.sunPos[1], tod.sunPos[2]);
    t.night = tod.night ?? 0;
    t.haze = tod.haze ?? 1;
  }

  // 장 시간대 (1권 stageVariant): 밤·아침·새벽·저녁 — 무대 기본 위에 덧입힌다
  const ct = chapterTimePreset(chapterTimeFor(stageId));
  if (ct) {
    t.sky.setHex(ct.sky);
    t.sun.setHex(ct.sunColor); t.sunI = ct.sunIntensity;
    t.hemi.setHex(ct.hemiColor); t.hemiG.setHex(ct.hemiGround); t.hemiI = ct.hemiIntensity;
    t.pos.set(ct.sunPos[0], ct.sunPos[1], ct.sunPos[2]);
    if (ct.fog) { t.fog.setHex(ct.fog.color); t.fogD = ct.fog.density; }
    else t.fogD = 0;
    t.night = ct.night ?? 0;
    t.haze = ct.haze ?? 1;
  }
}

/** 장면의 지금 값 → SRC */
function snapshot(d: AtmosphereDeps): void {
  const s = SRC;
  const bg = d.scene.background;
  if (bg instanceof THREE.Color) s.sky.copy(bg); else s.sky.copy(TGT.sky);
  s.sun.copy(d.sun.color); s.sunI = d.sun.intensity;
  s.hemi.copy(d.hemi.color); s.hemiG.copy(d.hemi.groundColor); s.hemiI = d.hemi.intensity;
  s.pos.copy(d.sun.position);
  const f = d.scene.fog;
  if (f instanceof THREE.FogExp2) { s.fog.copy(f.color); s.fogD = f.density; }
  else { s.fog.copy(TGT.fog); s.fogD = 0; }
  const n = d.scene.userData.night;
  s.night = typeof n === 'number' ? n : 0;
  const hz = d.scene.userData.haze;
  s.haze = typeof hz === 'number' ? hz : 1;
}

/** SRC→TGT 사이 p(0..1) 값을 장면에 쓴다 (할당 없음 — 안개를 처음 켤 때만 하나 만든다) */
function write(d: AtmosphereDeps, p: number): void {
  const { scene, sun, hemi } = d;
  const s = SRC, t = TGT;
  if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color();
  (scene.background as THREE.Color).lerpColors(s.sky, t.sky, p);
  sun.color.lerpColors(s.sun, t.sun, p);
  sun.intensity = s.sunI + (t.sunI - s.sunI) * p;
  hemi.color.lerpColors(s.hemi, t.hemi, p);
  hemi.groundColor.lerpColors(s.hemiG, t.hemiG, p);
  hemi.intensity = s.hemiI + (t.hemiI - s.hemiI) * p;
  sun.position.lerpVectors(s.pos, t.pos, p);
  scene.userData.night = s.night + (t.night - s.night) * p;
  scene.userData.haze = s.haze + (t.haze - s.haze) * p;
  const fd = s.fogD + (t.fogD - s.fogD) * p;
  if (fd <= 0) { scene.fog = null; return; }
  if (!(scene.fog instanceof THREE.FogExp2)) scene.fog = new THREE.FogExp2(t.fog.getHex(), fd);
  const fog = scene.fog as THREE.FogExp2;
  fog.color.lerpColors(s.fog, t.fog, p);
  fog.density = fd;
}

/** 페이드 한 칸 간격 (ms) */
const FADE_TICK_MS = 33;

function applyTo(a: NonNullable<typeof active>, region: Region, stageId: StageId, fadeSec: number): void {
  const d = a.deps;
  if (a.fadeId !== null) { clearInterval(a.fadeId); a.fadeId = null; }
  a.region = region;
  a.stageId = stageId;
  fillTarget(d.currentBook(), region, stageId);
  if (fadeSec <= 0) {
    // 바로: 선명한 3D 복셀 픽셀 아트를 위해 안개는 소돔·밤 같은 장 시간대에서만
    syncSrc();
    d.scene.background = new THREE.Color(); // 무대마다 새 색 객체 (다른 곳이 쥔 색을 건드리지 않게)
    d.scene.fog = null;
    write(d, 1);
    return;
  }
  snapshot(d);
  d.scene.background = new THREE.Color().copy(SRC.sky);
  const t0 = performance.now();
  const ms = fadeSec * 1000;
  const id = setInterval(() => {
    const p = Math.min(1, (performance.now() - t0) / ms);
    write(d, p);
    if (p >= 1) { clearInterval(id); if (a.fadeId === id) a.fadeId = null; }
  }, FADE_TICK_MS);
  a.fadeId = id;
}

/** 바로 입힐 때는 SRC 를 TGT 와 같게 (write(…, 1) 이 TGT 를 그대로 쓰게) */
function syncSrc(): void {
  const s = SRC, t = TGT;
  s.sky.copy(t.sky); s.sun.copy(t.sun); s.sunI = t.sunI; s.hemi.copy(t.hemi); s.hemiG.copy(t.hemiG); s.hemiI = t.hemiI;
  s.pos.copy(t.pos); s.fog.copy(t.fog); s.fogD = t.fogD; s.night = t.night; s.haze = t.haze;
}

/**
 * 무대를 불러올 때 지역 팔레트 기반 하늘·태양·반구광·안개를 맞추고, 책·무대별 시간대 프리셋(timeOfDay.ts)과
 * 장 시간대(1권 stageVariant — setChapterTime)를 덧입힌다. 돌려주는 함수는 스테이지를 불러올 때마다 부른다.
 */
export function createAtmosphere(deps: AtmosphereDeps): (region: Region, stageId: StageId) => void {
  if (active?.fadeId != null) clearInterval(active.fadeId);
  const a: NonNullable<typeof active> = { deps, region: null, stageId: null, fadeId: null };
  active = a;
  return (region, stageId) => {
    deps.setMinimapLabel(MINIMAP_LABELS[stageId] ?? '');
    applyTo(a, region, stageId, 0);
  };
}
