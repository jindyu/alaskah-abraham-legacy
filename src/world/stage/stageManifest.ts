/**
 * 무대 형식 v0 (`public/stages/<id>/stage.json`). Blender `tools/blender/export_stage.py` 가 쓴다.
 *  - 높이: height.u16 (원시 16비트 리틀 엔디언, grid 곱 개수)
 *  - 땅 종류: splat.u8 (표본마다 RGBA: 모래·흙·풀·바위). 해상도는 splatGrid (없으면 grid)
 *  - 마스크: mask.u8 (표본마다 RGBA: 걸을 수 있음·식생 밀도·물·예비)
 *  - 소품·마커: props.glb
 */

export const STAGE_FORMAT_VERSION = 0;

export interface StageManifest {
  id: string;
  version: number;
  terrain: {
    size: [number, number];
    grid: [number, number];
    /** 땅 종류 지도 해상도 (없으면 grid 와 같음) */
    splatGrid?: [number, number];
    height: { file: string; min: number; max: number };
    splat: string | null;
    mask: string | null;
    palette: { sand: string; dirt: string; grass: string; rock: string };
    jitter: number;
    seed: number;
  };
  props: string | null;
  sun: { dir: [number, number, number]; time: string };
}

export type ManifestResult = { ok: true; manifest: StageManifest } | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isVec = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every(isNum);
const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isFile = (v: unknown): v is string => isStr(v) && !v.includes('/') && !v.includes('..');

export function parseStageManifest(json: unknown): ManifestResult {
  const e: string[] = [];
  if (!isObj(json)) return { ok: false, errors: ['stage.json: not an object'] };
  if (!isStr(json.id) || !/^[a-z0-9_]+$/.test(json.id)) e.push('id: lowercase letters, digits, _ only');
  if (json.version !== STAGE_FORMAT_VERSION) e.push(`version: expected ${STAGE_FORMAT_VERSION}`);
  const t = json.terrain;
  if (!isObj(t)) {
    e.push('terrain: missing');
  } else {
    if (!isVec(t.size, 2) || !(t.size as number[]).every((v) => v > 0)) e.push('terrain.size: [x, z] meters > 0');
    if (!isVec(t.grid, 2) || !(t.grid as number[]).every((v) => Number.isInteger(v) && v >= 2 && v <= 2049)) {
      e.push('terrain.grid: [nx, nz] integers in 2..2049');
    }
    if (t.splatGrid !== undefined && !(isVec(t.splatGrid, 2) && (t.splatGrid as number[]).every((v) => Number.isInteger(v) && v >= 2 && v <= 4097))) {
      e.push('terrain.splatGrid: [nx, nz] integers in 2..4097');
    }
    const h = t.height;
    if (!isObj(h) || !isFile(h.file) || !isNum(h.min) || !isNum(h.max) || !(h.max > h.min)) {
      e.push('terrain.height: { file, min, max } with max > min');
    }
    if (t.splat !== null && !isFile(t.splat)) e.push('terrain.splat: file name or null');
    if (t.mask !== null && !isFile(t.mask)) e.push('terrain.mask: file name or null');
    const p = t.palette;
    if (!isObj(p) || !isHex(p.sand) || !isHex(p.dirt) || !isHex(p.grass) || !isHex(p.rock)) {
      e.push('terrain.palette: sand/dirt/grass/rock as #rrggbb');
    }
    if (!isNum(t.jitter) || t.jitter < 0 || t.jitter > 0.5) e.push('terrain.jitter: 0..0.5');
    if (!isNum(t.seed) || !Number.isInteger(t.seed)) e.push('terrain.seed: integer');
  }
  if (json.props !== null && !isFile(json.props)) e.push('props: file name or null');
  const s = json.sun;
  if (!isObj(s) || !isVec(s.dir, 3) || !isStr(s.time)) e.push('sun: { dir: [x,y,z], time }');
  else if (!((s.dir as number[])[1] < 0)) e.push('sun.dir: y must point down (< 0)');
  if (e.length) return { ok: false, errors: e };
  return { ok: true, manifest: json as unknown as StageManifest };
}
