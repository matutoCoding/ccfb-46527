/** 截取天空页 WebGPU 画面用于人工目检：SKY_T=epochMs SKY_OUT=shots/xx.png */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
mkdirSync(join(root, 'shots'), { recursive: true });
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.SMOKE_URL ?? 'http://127.0.0.1:4180/';
const t = process.env.SKY_T;
const out = process.env.SKY_OUT ?? 'shots/sky-shot.png';
const extra = process.env.SKY_EXTRA_QUERY ?? '';
const query = `?point=p-mohe-beijicun${t ? `&t=${t}` : ''}${extra ? `&${extra}` : ''}`;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu-sandbox', '--enable-unsafe-webgpu', '--enable-features=WebGPU,WebGPUService'],
  defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
const errs: string[] = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(BASE + '#/sky' + query, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const s = (window as unknown as { __auroraSky?: { stats?: { fps: number } } }).__auroraSky;
  return !!s?.stats && s.stats.fps > 0;
}, { timeout: 30000 });
await new Promise((r) => setTimeout(r, 1000));
await page.evaluate(() => document.querySelector<HTMLElement>('.seg button[data-q="high"]')?.click());
await new Promise((r) => setTimeout(r, 800));
if (process.env.SKY_PROJ === 'perspective') {
  await page.evaluate(() => document.querySelector<HTMLElement>('.seg button[data-proj="perspective"]')?.click());
  await new Promise((r) => setTimeout(r, 1500));
}
await new Promise((r) => setTimeout(r, 1200));
const info = await page.evaluate(() => {
  const s = (window as unknown as { __auroraSky: { mode: string; stats: unknown } }).__auroraSky;
  return { mode: s.mode, stats: s.stats };
});
await page.screenshot({ path: join(root, out) });
console.log('saved', out, JSON.stringify(info), 'errors:', errs.slice(0, 5));
await browser.close();
