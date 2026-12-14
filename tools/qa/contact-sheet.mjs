#!/usr/bin/env node
/**
 * 캡처 여러 장을 한 장의 밀착 인화(contact sheet)로 모은다 — 샷 리스트와 대조할 때 한눈에 보려고.
 *   node tools/qa/contact-sheet.mjs <out.png> <cols> <img...>
 * 이미지마다 파일 이름을 아래에 적는다. 외부 이미지 도구 없이 puppeteer 로 HTML 격자를 찍는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const [out, colsArg, ...imgs] = process.argv.slice(2);
if (!out || !colsArg || imgs.length === 0) {
  console.error('usage: contact-sheet.mjs <out.png> <cols> <img...>');
  process.exit(1);
}
const cols = Math.max(1, Number(colsArg));
const CELL_W = Number(process.env.CELL_W ?? 480);
const cells = imgs.filter((p) => fs.existsSync(p)).map((p) => {
  const b64 = fs.readFileSync(p).toString('base64');
  return `<figure><img src="data:image/png;base64,${b64}"><figcaption>${path.basename(p)}</figcaption></figure>`;
});
const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#111;color:#ddd;font:12px sans-serif}
main{display:grid;grid-template-columns:repeat(${cols},${CELL_W}px);gap:4px;padding:4px}
figure{margin:0}img{width:${CELL_W}px;display:block}figcaption{padding:2px 0}
</style><main>${cells.join('')}</main>`;

const launchOpts = { headless: true, args: ['--no-sandbox'] };
if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
else if (process.platform === 'darwin') launchOpts.executablePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
else launchOpts.channel = 'chrome';
const browser = await puppeteer.launch(launchOpts);
const page = await browser.newPage();
await page.setViewport({ width: cols * (CELL_W + 4) + 4, height: 400 });
await page.setContent(html, { waitUntil: 'load' });
await page.screenshot({ path: out, fullPage: true });
await browser.close();
console.log(`contact sheet: ${out} (${cells.length} images)`);
