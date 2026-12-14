// 비교 스크린샷: 같은 구도로 여러 설정을 찍는다 (빌드된 dist 를 미리보기 서버로 띄움).
//   node tools/qa/shots.mjs --out <폴더> name=<쿼리> [name=<쿼리> ...] [--size 1280x720]
//   예: node tools/qa/shots.mjs --out docs/reboot/shots/exp a='stage=test_dunes&cam=near' b='stage=test_dunes&time=dusk&cam=near'
// 먼저 `npx vite build` 가 되어 있어야 한다.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const opt = (name, dflt) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const OUT = path.join(root, opt('--out', 'docs/reboot/shots/exp'));
const [W, H] = opt('--size', '1280x720').split('x').map(Number);
const shots = argv.filter((a) => /^[a-z0-9_]+=/.test(a)).map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]);
const PORT = 5176;
const BASE = `http://localhost:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'ignore' });
let browser;
let failed = false;
try {
  for (let k = 0; k < 100; k++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* 아직 */ }
    await sleep(150);
  }
  const launch = { headless: true, args: ['--no-sandbox', '--enable-gpu', '--ignore-gpu-blocklist'] };
  if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH; else launch.channel = 'chrome';
  browser = await puppeteer.launch(launch);
  mkdirSync(OUT, { recursive: true });
  for (const [name, query] of shots) {
    const page = await browser.newPage();
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text().slice(0, 1500)); });
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.setViewport({ width: W, height: H });
    await page.goto(`${BASE}?${query}&qa=1&freeze=1`, { waitUntil: 'load' });
    let s = null;
    for (let k = 0; k < 300 && !(s?.ready || s?.error); k++) {
      s = await page.evaluate(() => window.__reboot?.state() ?? null).catch(() => null);
      await sleep(100);
    }
    await sleep(1500);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    if (!s?.ready) failed = true;
    if (errs.length) { failed = true; console.log(errs.join('\n')); }
    console.log(`[shots] ${name}: ${s?.ready ? `tris ${s.triangles}, terrain ${s.terrainMs.toFixed(0)}ms` : `FAIL ${s?.error ?? 'timeout'}`}`);
    await page.close();
  }
} finally {
  await browser?.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
