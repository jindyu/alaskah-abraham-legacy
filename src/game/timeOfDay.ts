/**
 * 책·무대별 시간대(하늘색·태양 색/세기/방향·반구광) 프리셋 (순수, three.js 없음).
 * 같은 무대(예: 마므레)도 3권은 별빛 밤, 4권은 한낮처럼 첫인상이 달라지고 그림자 방향도 바뀐다.
 * null 이면 지역 기본 대기(createGame.applyAtmosphere)를 그대로 쓴다.
 */
export interface TimeOfDay {
  /** 하늘(배경) 색. 없으면 지역 기본 */
  sky?: number;
  sunColor: number;
  sunIntensity: number;
  hemiColor: number;
  hemiGround: number;
  hemiIntensity: number;
  /** 태양 위치 (그림자 방향) */
  sunPos: readonly [number, number, number];
  /**
   * 밤 색 보정 세기 (0 = 낮, 1 = 깊은 밤). 렌더러가 이 값만큼 달빛 남색으로 눌러 주고, 밝은 불빛(등잔·횃불·화로)은 그대로 둔다.
   * 등불 점광원 풀(gameLights.ts)도 이 값으로 켜진다. 없으면 0
   */
  night?: number;
  /**
   * 대기 원근 배율 (1 = 기본, 렌더러가 scene.userData.haze 로 읽는다). 새벽 물안개·저녁 먼지는 원경이 더 옅고, 한낮·밤은 덜하다. 없으면 1
   */
  haze?: number;
}

// 달빛 밤: 하늘은 깊은 남색이되 완전한 검정은 피하고, 달빛(차가운 키라이트)+보라빛 반구광으로 지면·윤곽이 읽히게
const NIGHT: TimeOfDay = { sky: 0x101e52, sunColor: 0xa8c0ff, sunIntensity: 2.1, hemiColor: 0x6a7cd8, hemiGround: 0x34407c, hemiIntensity: 1.5, sunPos: [-10, 14, -6], haze: 0.9 };
const NOON: TimeOfDay = { sunColor: 0xfffbe8, sunIntensity: 2.8, hemiColor: 0xfff8f0, hemiGround: 0x9a7448, hemiIntensity: 1.3, sunPos: [1, 20, 2], haze: 0.85 };
const GOLDEN: TimeOfDay = { sunColor: 0xffd890, sunIntensity: 2.5, hemiColor: 0xffe8c8, hemiGround: 0x9c7a50, hemiIntensity: 1.6, sunPos: [12, 9, -8], haze: 1.15 };
const DAWN: TimeOfDay = { sky: 0xe8a888, sunColor: 0xffc8a0, sunIntensity: 2.4, hemiColor: 0xf6d6c8, hemiGround: 0xa08068, hemiIntensity: 1.9, sunPos: [-14, 7, 8], haze: 1.4 };
const DUSK: TimeOfDay = { sky: 0x7a4c6e, sunColor: 0xff9a60, sunIntensity: 2.2, hemiColor: 0xe0a8a8, hemiGround: 0x7a5658, hemiIntensity: 1.55, sunPos: [-12, 5, 6], haze: 1.2 };
const AFTERNOON: TimeOfDay = { sunColor: 0xffe0a8, sunIntensity: 2.5, hemiColor: 0xe8e0d0, hemiGround: 0x8a7050, hemiIntensity: 1.4, sunPos: [12, 10, 6] };

/** 이 책·무대의 시간대 프리셋 (없으면 null) */
export function timeOfDayFor(book: number, stageId: string): TimeOfDay | null {
  switch (book) {
    case 3: return NIGHT;                              // 별과 언약: 별빛 밤
    case 4:
      if (stageId === 'sodom') return null;            // 소돔: 유황불 하늘은 지역 기본
      return NOON;                                     // 마므레 한낮 (세 나그네)
    case 5: return stageId === 'moriah' ? DAWN : AFTERNOON; // 모리아 새벽 / 브엘세바 오후
    case 6: return stageId === 'nahor_well' ? DUSK : GOLDEN; // 나홀 해질녘 / 헤브론 황금빛
    default: return null;
  }
}

/** 환경 입자(분위기용으로 플레이어 주변에 가볍게 뿌림). 없으면 null */
export type AmbientKind = 'glory_sparkles' | 'embers' | 'trail_dust';

export function ambientFor(book: number, stageId: string): AmbientKind | null {
  if (stageId === 'sodom') return 'embers';                  // 유황불 속 불씨
  if (book === 3) return 'glory_sparkles';                   // 별빛 밤의 반딧불
  if (book === 6 && stageId === 'nahor_well') return 'glory_sparkles'; // 해질녘 빛 알갱이
  if (stageId === 'beersheba' || stageId === 'hebron_machpelah' || stageId === 'siddim_hobah') return 'trail_dust'; // 마른 땅의 먼지
  return null;
}

// ── 1권: 장 명세의 stageVariant → 시간대 (docs/BOOK1_PLAN.md §3) ──

/** 장의 시간대. 'day' = 지역 기본(한낮) */
export type ChapterTime = 'day' | 'night' | 'morning' | 'dawn' | 'dusk';

/** 안개 (없으면 맑게) */
export interface TimeFog { color: number; density: number }

export interface ChapterTimeOfDay extends TimeOfDay {
  sky: number;
  fog: TimeFog | null;
}

/**
 * 1권 밤 (4장 옥상·5장 공방·8장 밤거리): 깊은 남색 하늘, 약한 달빛 키라이트, 낮은 반구광 + 남색 안개.
 * 흐린 낮처럼 보이지 않게 바탕을 어둡게 누르고(night=1 → 렌더러 밤 보정), 무대의 등잔·횃불(nightGlow + 등불 점광원 풀)과
 * 주인공 곁 달빛 보조광(gameLights)이 형태를 읽히게 한다
 */
const B1_NIGHT: ChapterTimeOfDay = {
  sky: 0x0c1538, sunColor: 0x8ea8ec, sunIntensity: 0.85, hemiColor: 0x4a5cae, hemiGround: 0x16182e, hemiIntensity: 0.5,
  sunPos: [-10, 14, -6], fog: { color: 0x0e1840, density: 0.007 }, night: 1, haze: 0.9,
};
/** 1권 아침 (5장 새벽 디졸브 뒤): 낮게 깔린 따뜻한 햇빛, 맑은 살구빛 하늘 */
const B1_MORNING: ChapterTimeOfDay = {
  sky: 0xf2c79a, sunColor: 0xffd8a8, sunIntensity: 2.4, hemiColor: 0xfde6cc, hemiGround: 0x9a7a58, hemiIntensity: 1.5,
  sunPos: [-14, 8, 8], fog: null, night: 0, haze: 1.2,
};
/** 1권 새벽 (해 뜨기 직전): 장밋빛·잿빛 하늘, 낮게 깔린 분홍 빛 — 밤보다 밝고 아침보다 차갑다 */
const B1_DAWN: ChapterTimeOfDay = {
  sky: 0xb07890, sunColor: 0xffb4a0, sunIntensity: 1.5, hemiColor: 0xb8a0c8, hemiGround: 0x3c3450, hemiIntensity: 1.05,
  sunPos: [-14, 5, 8], fog: { color: 0x8a6c88, density: 0.005 }, night: 0.22, haze: 1.4,
};
/** 1권 저녁 (12장 야곱의 장막·4장 첫 응시): 보랏빛 해 질 녘, 낮고 붉은 해 — 화로 불빛이 두드러질 만큼 어둑하되 인물·솥은 한눈에 */
const B1_DUSK: ChapterTimeOfDay = {
  sky: 0x4a2c4e, sunColor: 0xffa070, sunIntensity: 1.7, hemiColor: 0x7a7cc0, hemiGround: 0x2e2a44, hemiIntensity: 0.92,
  sunPos: [-12, 4, 6], fog: { color: 0x3a2644, density: 0.004 }, night: 0.3, haze: 1.2,
};

/** 시간대 프리셋 ('day' 는 null = 지역 기본) */
export function chapterTimePreset(time: ChapterTime | null | undefined): ChapterTimeOfDay | null {
  switch (time) {
    case 'night': return B1_NIGHT;
    case 'morning': return B1_MORNING;
    case 'dawn': return B1_DAWN;
    case 'dusk': return B1_DUSK;
    default: return null;
  }
}

function timeWord(word: string): ChapterTime | null {
  if (word.includes('night') || word.includes('midnight')) return 'night';
  if (word.includes('dusk') || word.includes('evening') || word.includes('sunset')) return 'dusk';
  if (word.includes('dawn')) return 'dawn';
  if (word.includes('morning') || word.includes('sunrise')) return 'morning';
  if (word.includes('day') || word.includes('noon')) return 'day';
  return null;
}

/** stageVariant(예: night_roof · night_to_morning · night_streets_east_gate · evening) → 장이 시작하는 시간대 */
export function variantStartTime(variant: string | null | undefined): ChapterTime | null {
  if (!variant) return null;
  const v = variant.toLowerCase();
  const i = v.indexOf('_to_');
  return timeWord(i >= 0 ? v.slice(0, i) : v);
}

/** stageVariant 가 'A_to_B' 꼴이면 장 안에서 넘어갈 시간대 B (예: night_to_morning → morning), 아니면 null */
export function variantEndTime(variant: string | null | undefined): ChapterTime | null {
  if (!variant) return null;
  const v = variant.toLowerCase();
  const i = v.indexOf('_to_');
  return i >= 0 ? timeWord(v.slice(i + 4)) : null;
}

/**
 * 명세에 stageVariant 가 없을 때의 1권 장별 시간대 (plan §1.3·§3).
 * 0·1장 장막과 11장 들판은 무대 자체가 밤/해 질 녘 조명(atmosphere.ts)이라 여기 두지 않는다.
 * 10장은 같은 장막이지만 새벽(밤을 새운 뒤) — 0장 밤과 첫눈에 갈리게 새벽 하늘·분홍 빛을 입힌다 (장막이 이를 보고 10장 구성을 고른다).
 */
const BOOK1_DEFAULT_TIME: Readonly<Record<number, ChapterTime>> = {
  4: 'night',  // 첫 부르심: 공방 밤 옥상
  5: 'night',  // 도끼: 밤 → (결과 장면 디졸브) 아침
  8: 'night',  // 밤중의 탈출: 우르 밤거리·동문
  10: 'dawn',  // 아브라함의 장막: 꺼져 가는 불, 새벽
  12: 'dusk',  // 그날 저녁 · 야곱의 장막
};

/**
 * 4장 「해와 달과 별을 바라보다」: 응시 단계 → 시간대. 0 = 해가 지는 저녁(해), 1 = 밤(달·별), 2 = 새벽(해가 다시 뜬다).
 * 장 대본이 응시를 마칠 때마다 setChapterTimeOfDay(ch4GazeTime(n), 2.5) 로 부른다 (atmosphere.ts)
 */
export function ch4GazeTime(gaze: number): ChapterTime {
  return gaze <= 0 ? 'dusk' : gaze === 1 ? 'night' : 'dawn';
}

/** 시간대의 밤 보정 세기 (0~1, 'day'·null = 0) */
export function chapterNight(time: ChapterTime | null | undefined): number {
  return chapterTimePreset(time)?.night ?? 0;
}

/** 1권 장의 시작 시간대: 명세의 stageVariant 우선, 없으면 장별 기본. null 이면 무대 기본 조명 */
export function book1ChapterTime(chapter: number, stageVariant?: string | null): ChapterTime | null {
  return variantStartTime(stageVariant) ?? BOOK1_DEFAULT_TIME[chapter] ?? null;
}
