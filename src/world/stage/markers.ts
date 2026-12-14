import { Quaternion, Vector3, type Object3D } from 'three';

/**
 * 마커: Blender 의 MARKERS 컬렉션에 둔 빈 객체. 내보내기 스크립트가 extras.marker = 1 을 붙인다.
 * 이름 = <접두사>_<id>. 코드는 접두사만 안다.
 */
export const MARKER_KINDS = ['spawn', 'gate', 'act', 'cam', 'path'] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];

export interface Marker {
  kind: MarkerKind;
  id: string;
  name: string;
  position: Vector3;
  quaternion: Quaternion;
  /** Blender 사용자 속성 (glTF extras) */
  props: Record<string, unknown>;
}

const NAME_RE = /^(spawn|gate|act|cam|path)_([a-z0-9][a-z0-9_]*)$/;

/** 'spawn_player' → { kind: 'spawn', id: 'player' }. 규칙에 맞지 않으면 null. */
export function parseMarkerName(name: string): { kind: MarkerKind; id: string } | null {
  const m = NAME_RE.exec(name);
  return m ? { kind: m[1] as MarkerKind, id: m[2] } : null;
}

/** Blender 가 이름이 겹칠 때 붙이는 '.001' (원본 glb 이름 기준. GLTFLoader 는 '.' 을 지워 'x001' 로 만든다). */
export function isDuplicateSuffix(name: string): boolean {
  return /\.\d{3}$/.test(name);
}

export interface MarkerScan {
  markers: Marker[];
  errors: string[];
}

/** 장면 그래프에서 마커를 모은다 (월드 좌표). 마커로 표시됐는데 이름이 규칙에 안 맞으면 errors. */
export function collectMarkers(root: Object3D): MarkerScan {
  root.updateMatrixWorld(true);
  const markers: Marker[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  root.traverse((o) => {
    const ud = o.userData as Record<string, unknown>;
    if (ud.marker !== 1 && ud.marker !== true) return;
    // GLTFLoader 는 이름을 바꾼다('.' 제거, 겹치면 '_1'). 원래 이름은 userData.name 에 있다.
    const name = typeof ud.name === 'string' ? ud.name : o.name;
    const parsed = parseMarkerName(name);
    if (!parsed || isDuplicateSuffix(name)) {
      errors.push(`marker '${name}': name must be <spawn|gate|act|cam|path>_<id> (lowercase), no .001 suffix`);
      return;
    }
    if (seen.has(name)) {
      errors.push(`marker '${name}': duplicate`);
      return;
    }
    seen.add(name);
    const position = new Vector3();
    const quaternion = new Quaternion();
    o.getWorldPosition(position);
    o.getWorldQuaternion(quaternion);
    const props: Record<string, unknown> = {};
    for (const k of Object.keys(ud)) if (k !== 'marker' && k !== 'name') props[k] = ud[k];
    markers.push({ kind: parsed.kind, id: parsed.id, name, position, quaternion, props });
  });
  return { markers, errors };
}

export function findMarker(markers: readonly Marker[], kind: MarkerKind, id: string): Marker | undefined {
  for (let k = 0; k < markers.length; k++) if (markers[k].kind === kind && markers[k].id === id) return markers[k];
  return undefined;
}
