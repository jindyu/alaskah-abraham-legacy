import { Group, Mesh, type BufferGeometry, type Material, type Object3D, type Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { heightfieldFromU16 } from '../terrain/heightfield.ts';
import { paletteFromHex } from '../terrain/terrainColor.ts';
import { TerrainGrid } from '../terrain/terrainGrid.ts';
import { createTerrainMaterial, disposeTerrainMaterial } from '../terrain/terrainMaterial.ts';
import { buildTerrainChunks, byteMapFromBuffer, type ByteMap } from '../terrain/terrainMesh.ts';
import { collectMarkers, type Marker } from './markers.ts';
import { parseStageManifest, type StageManifest } from './stageManifest.ts';

export interface StageStats {
  /** 지형 메시 생성 시간 (ms) */
  terrainMs: number;
  /** 파일 받기 + 파싱 + 생성 전체 (ms) */
  loadMs: number;
  terrainTriangles: number;
  chunks: number;
}

export interface LoadedStage {
  manifest: StageManifest;
  grid: TerrainGrid;
  mask: ByteMap | null;
  /** 지형 + 소품을 담은 뿌리. 장면에 이것만 붙인다. */
  root: Group;
  markers: Marker[];
  stats: StageStats;
  /** 지오메트리·재질·텍스처를 모두 해제한다. 두 번 불러도 안전하다. */
  dispose(): void;
}

export interface StageBuffers {
  height: ArrayBuffer;
  splat: ArrayBuffer | null;
  mask: ArrayBuffer | null;
}

/** 받아 온 데이터로 무대를 짓는다 (네트워크 없음 — 테스트에서 직접 부른다). */
export function buildStage(
  manifest: StageManifest, buffers: StageBuffers, props: Object3D | null,
): LoadedStage {
  const t0 = performance.now();
  const t = manifest.terrain;
  const [nx, nz] = t.grid;
  const hf = heightfieldFromU16(buffers.height, nx, nz, t.size[0], t.size[1], t.height.min, t.height.max);
  const grid = new TerrainGrid(hf, t.jitter, t.seed);
  const [snx, snz] = t.splatGrid ?? t.grid;
  const splat = buffers.splat ? byteMapFromBuffer(buffers.splat, snx, snz, 'splat') : null;
  const mask = buffers.mask ? byteMapFromBuffer(buffers.mask, nx, nz, 'mask') : null;
  const palette = paletteFromHex(t.palette);
  const chunks = buildTerrainChunks(grid);
  const terrainMs = performance.now() - t0;

  const root = new Group();
  root.name = `stage:${manifest.id}`;
  const terrain = new Group();
  terrain.name = 'terrain';
  const material = createTerrainMaterial(splat, palette, t.size[0], t.size[1]);
  for (const c of chunks) {
    const m = new Mesh(c.geometry, material);
    m.name = `terrain_${c.i0}_${c.j0}`;
    m.castShadow = true;
    m.receiveShadow = true;
    terrain.add(m);
  }
  root.add(terrain);

  let markers: Marker[] = [];
  if (props) {
    props.traverse((o) => {
      if ((o as Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    root.add(props);
    const scan = collectMarkers(props);
    if (scan.errors.length) throw new Error(`stage '${manifest.id}' markers:\n${scan.errors.join('\n')}`);
    markers = scan.markers;
  }

  let disposed = false;
  return {
    manifest, grid, mask, root, markers,
    stats: { terrainMs, loadMs: terrainMs, terrainTriangles: grid.triangleCount, chunks: chunks.length },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      disposeTree(root);
      disposeTerrainMaterial(material); // 텍스처가 uniform 에만 있어 disposeTree 가 못 찾는다
    },
  };
}

export interface LoadOptions {
  /** 무대 폴더들의 부모 URL. 기본 './stages/' */
  baseUrl?: string;
}

/** `<baseUrl><id>/stage.json` 과 딸린 파일을 받아 무대를 짓는다. */
export async function loadStage(id: string, opts: LoadOptions = {}): Promise<LoadedStage> {
  const t0 = performance.now();
  const base = `${opts.baseUrl ?? './stages/'}${id}/`;
  const parsed = parseStageManifest(await fetchJson(`${base}stage.json`));
  if (!parsed.ok) throw new Error(`stage '${id}' stage.json:\n${parsed.errors.join('\n')}`);
  const m = parsed.manifest;
  if (m.id !== id) throw new Error(`stage '${id}': stage.json id is '${m.id}'`);
  const [height, splat, mask, props] = await Promise.all([
    fetchBuffer(`${base}${m.terrain.height.file}`),
    m.terrain.splat ? fetchBuffer(`${base}${m.terrain.splat}`) : Promise.resolve(null),
    m.terrain.mask ? fetchBuffer(`${base}${m.terrain.mask}`) : Promise.resolve(null),
    m.props ? new GLTFLoader().loadAsync(`${base}${m.props}`).then((g) => g.scene) : Promise.resolve(null),
  ]);
  const stage = buildStage(m, { height, splat, mask }, props);
  stage.stats.loadMs = performance.now() - t0;
  return stage;
}

async function fetchJson(url: string): Promise<unknown> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const text = await r.text();
  try {
    return JSON.parse(text);
  } catch {
    // 개발·미리보기 서버는 없는 파일에 index.html 을 돌려준다
    throw new Error(`${url}: not found or not JSON (does the stage exist?)`);
  }
}

async function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

/** 공유된 지오메트리·재질·텍스처도 한 번씩만 해제한다. */
function disposeTree(root: Object3D): void {
  const geos = new Set<BufferGeometry>();
  const mats = new Set<Material>();
  const texs = new Set<Texture>();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    geos.add(mesh.geometry);
    const mm = mesh.material;
    if (Array.isArray(mm)) for (const x of mm) mats.add(x);
    else mats.add(mm);
  });
  for (const mat of mats) {
    for (const v of Object.values(mat)) if (v && (v as Texture).isTexture) texs.add(v as Texture);
  }
  for (const g of geos) g.dispose();
  for (const t of texs) t.dispose();
  for (const m of mats) m.dispose();
}
