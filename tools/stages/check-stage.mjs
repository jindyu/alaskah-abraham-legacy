// 무대 폴더 검사: node tools/stages/check-stage.mjs <stage id> [--json]
// stage.json 검증은 게임 코드(src/world/stage/stageManifest.ts)를 그대로 쓴다 (Node 의 TS 타입 제거 실행).
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { parseStageManifest } from '../../src/world/stage/stageManifest.ts';
import { parseMarkerName, isDuplicateSuffix } from '../../src/world/stage/markers.ts';
import { heightfieldFromU16 } from '../../src/world/terrain/heightfield.ts';
import { TerrainGrid } from '../../src/world/terrain/terrainGrid.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const id = process.argv[2];
const asJson = process.argv.includes('--json');
if (!id || !/^[a-z0-9_]+$/.test(id)) {
  console.error('usage: check-stage.mjs <stage id> [--json]');
  process.exit(2);
}

/** 예산 (05 문서 §6). 경고는 실패가 아니다. */
const BUDGET = { propTrianglesWarn: 300_000, materialsWarn: 32, stageBytesMax: 12 * 1024 * 1024, groundTolerance: 0.5 };

const dir = path.join(root, 'public/stages', id);
const errors = [];
const warnings = [];
const info = {};

function readJson(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { errors.push(`${path.basename(p)}: ${e.message}`); return null; }
}

function expectSize(file, bytes, what) {
  const p = path.join(dir, file);
  if (!existsSync(p)) { errors.push(`${file}: missing`); return null; }
  const size = statSync(p).size;
  if (size !== bytes) errors.push(`${file}: ${what} needs ${bytes} bytes, file has ${size}`);
  return readFileSync(p);
}

/** glb → { json } (외부 라이브러리 없이 헤더와 JSON 청크만 읽는다) */
function readGlb(buf) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a glb (magic)');
  if (buf.readUInt32LE(4) !== 2) throw new Error(`glTF version ${buf.readUInt32LE(4)} (need 2)`);
  if (buf.readUInt32LE(8) !== buf.length) throw new Error('glb length field does not match file size');
  const len = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error('first chunk is not JSON');
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}

/** glTF 노드의 월드 행렬 (부모 사슬을 따라 곱한다). */
function worldMatrix(nodes, parentOf, k) {
  const m = new Matrix4();
  for (let n = k; n !== undefined; n = parentOf.get(n)) {
    const node = nodes[n];
    const local = new Matrix4();
    if (node.matrix) local.fromArray(node.matrix);
    else local.compose(new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
    m.premultiply(local);
  }
  return m;
}

/** 프리미티브가 그리는 삼각형 수 (목록·띠·부채). 선·점은 0. */
function primitiveTriangles(prim, acc) {
  const n = prim.indices !== undefined ? acc[prim.indices].count : acc[prim.attributes.POSITION].count;
  const mode = prim.mode ?? 4;
  if (mode === 4) return Math.floor(n / 3);
  if (mode === 5 || mode === 6) return Math.max(0, n - 2);
  return 0;
}

if (!existsSync(dir)) {
  errors.push(`public/stages/${id}: folder missing`);
} else {
  const raw = readJson(path.join(dir, 'stage.json'));
  const parsed = raw && parseStageManifest(raw);
  if (parsed && !parsed.ok) errors.push(...parsed.errors.map((e) => `stage.json ${e}`));
  if (parsed?.ok) {
    const m = parsed.manifest;
    if (m.id !== id) errors.push(`stage.json id '${m.id}' != folder '${id}'`);
    const [nx, nz] = m.terrain.grid;
    const [sx, sz] = m.terrain.size;
    info.grid = `${nx}x${nz}`;
    info.cell = `${(sx / (nx - 1)).toFixed(2)}m x ${(sz / (nz - 1)).toFixed(2)}m`;
    info.terrainTriangles = (nx - 1) * (nz - 1) * 2;
    const hbuf = expectSize(m.terrain.height.file, nx * nz * 2, `grid ${nx}x${nz} (u16)`);
    const [snx, snz] = m.terrain.splatGrid ?? [nx, nz];
    info.splatGrid = `${snx}x${snz} (${(sx / (snx - 1)).toFixed(2)}m)`;
    if (m.terrain.splat) expectSize(m.terrain.splat, snx * snz * 4, `splat grid ${snx}x${snz} (RGBA)`);
    if (m.terrain.mask) expectSize(m.terrain.mask, nx * nz * 4, `grid ${nx}x${nz} (RGBA)`);
    // 게임과 같은 코드로 지형을 세워, 마커 접지를 화면에 그려지는 메시 높이로 잰다
    let grid = null;
    if (hbuf && hbuf.length === nx * nz * 2) {
      const ab = hbuf.buffer.slice(hbuf.byteOffset, hbuf.byteOffset + hbuf.byteLength);
      grid = new TerrainGrid(heightfieldFromU16(ab, nx, nz, sx, sz, m.terrain.height.min, m.terrain.height.max), m.terrain.jitter, m.terrain.seed);
    }
    if (!m.props) errors.push('marker spawn_player is required (stage has no props.glb)');

    if (m.props) {
      const p = path.join(dir, m.props);
      if (!existsSync(p)) {
        errors.push(`${m.props}: missing`);
      } else {
        let gl = null;
        try { gl = readGlb(readFileSync(p)); } catch (e) { errors.push(`${m.props}: ${e.message}`); }
        if (gl) {
          const nodes = gl.nodes ?? [];
          const acc = gl.accessors ?? [];
          let tris = 0;
          for (const n of nodes) {
            if (n.mesh === undefined) continue;
            for (const prim of gl.meshes[n.mesh].primitives) tris += primitiveTriangles(prim, acc);
          }
          info.propTriangles = tris;
          info.materials = (gl.materials ?? []).length;
          if (tris > BUDGET.propTrianglesWarn) warnings.push(`props: ${tris} triangles (budget ${BUDGET.propTrianglesWarn})`);
          if (info.materials > BUDGET.materialsWarn) warnings.push(`props: ${info.materials} materials (budget ${BUDGET.materialsWarn})`);

          const parentOf = new Map();
          nodes.forEach((n, k) => (n.children ?? []).forEach((c) => parentOf.set(c, k)));
          const seen = new Set();
          const markers = [];
          nodes.forEach((n, k) => {
            const isMarker = n.extras && (n.extras.marker === 1 || n.extras.marker === true);
            if (!isMarker) {
              if (n.mesh === undefined && !n.children?.length) warnings.push(`node '${n.name}': empty without marker flag (put it in MARKERS?)`);
              return;
            }
            if (!parseMarkerName(n.name) || isDuplicateSuffix(n.name)) {
              errors.push(`marker '${n.name}': name must be <spawn|gate|act|cam|path>_<id> (lowercase), no .001`);
              return;
            }
            if (seen.has(n.name)) { errors.push(`marker '${n.name}': duplicate`); return; }
            seen.add(n.name);
            markers.push(n.name);
            if (grid && n.name.startsWith('spawn_')) {
              const p = new Vector3().setFromMatrixPosition(worldMatrix(nodes, parentOf, k));
              if (Math.abs(p.x) > sx / 2 || Math.abs(p.z) > sz / 2) {
                errors.push(`marker '${n.name}': at (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) — outside the ${sx}x${sz}m terrain`);
                return;
              }
              const gap = p.y - grid.heightAt(p.x, p.z);
              if (Math.abs(gap) > BUDGET.groundTolerance) {
                errors.push(`marker '${n.name}': ${gap.toFixed(2)}m off the ground (axis convention or placement wrong)`);
              } else {
                info[`ground_${n.name}`] = `${gap.toFixed(3)}m`;
              }
            }
          });
          info.markers = markers;
          if (!seen.has('spawn_player')) errors.push('marker spawn_player is required');
        }
      }
    }
  }
  let bytes = 0;
  for (const f of ['stage.json', 'height.u16', 'splat.u8', 'mask.u8', 'props.glb']) {
    const p = path.join(dir, f);
    if (existsSync(p)) bytes += statSync(p).size;
  }
  info.bytes = bytes;
  if (bytes > BUDGET.stageBytesMax) errors.push(`stage folder ${bytes} bytes > ${BUDGET.stageBytesMax}`);
}

const result = { stage: id, ok: errors.length === 0, errors, warnings, info };
if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`stage:check ${id} — ${result.ok ? 'OK' : 'FAILED'}`);
  for (const [k, v] of Object.entries(info)) console.log(`  ${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
  for (const w of warnings) console.log(`  warn: ${w}`);
  for (const e of errors) console.log(`  ERROR: ${e}`);
}
process.exit(result.ok ? 0 : 1);
