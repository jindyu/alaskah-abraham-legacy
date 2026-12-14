// Blender 헤드리스 실행 도우미.
//   node tools/blender/run.mjs make_test_dunes
//   node tools/blender/run.mjs export <stage id>
// Blender 위치: 환경 변수 BLENDER_PATH, 없으면 macOS 기본 설치 위치.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const blender = process.env.BLENDER_PATH ?? '/Applications/Blender.app/Contents/MacOS/Blender';
if (!existsSync(blender)) {
  console.error(`Blender not found at ${blender} (set BLENDER_PATH)`);
  process.exit(2);
}

const [cmd, id] = process.argv.slice(2);
let args;
if (cmd === 'make_test_dunes') {
  args = ['--factory-startup', '-b', '--python-exit-code', '1', '--python', 'tools/blender/make_test_dunes.py',
    '--', '--out', 'art/stages/test_dunes.blend'];
} else if (cmd === 'export' && id && /^[a-z0-9_]+$/.test(id)) {
  const blend = `art/stages/${id}.blend`;
  if (!existsSync(path.join(root, blend))) {
    console.error(`${blend} not found`);
    process.exit(2);
  }
  args = ['--factory-startup', '-b', blend, '--python-exit-code', '1', '--python', 'tools/blender/export_stage.py',
    '--', '--id', id, '--out', `public/stages/${id}`];
} else {
  console.error('usage: run.mjs make_test_dunes | export <stage id>');
  process.exit(2);
}

const t0 = Date.now();
const r = spawnSync(blender, args, { cwd: root, encoding: 'utf8' });
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
// Blender 의 시작 잡음은 빼고, 우리 스크립트 출력과 오류만 보인다
for (const line of out.split('\n')) {
  if (/\[(make_test_dunes|export_stage)\]|Error|Traceback|File "|^\s{2,}\S/.test(line)) console.log(line);
}
console.log(`blender ${cmd}: exit ${r.status} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
process.exit(r.status ?? 1);
