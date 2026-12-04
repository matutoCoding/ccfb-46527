/** 截取总览页迷你天空画布，诊断缩略图极光缺失 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
mkdirSync(join(root, 'shots'), { recursive: true });
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.SMOKE_URL ?? 'http://127.0.0.1:4180/';

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--enable-unsafe-webgpu'],
  defaultViewport: { width: 1600, height: 1000 },
});
const page = await browser.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log(`[console.error]`, m.text().slice(0, 500)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(BASE + '#/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => (window as unknown as { __auroraLab?: { data?: { ready?: boolean } } }).__auroraLab?.data?.ready === true, { timeout: 60000 });
await new Promise((r) => setTimeout(r, 3000));
const info = await page.evaluate(() => {
  const c = document.querySelector('#overview-mini-sky') as HTMLCanvasElement | null;
  if (!c) return { found: false };
  return { found: true, width: c.width, height: c.height, clientW: c.clientWidth, clientH: c.clientHeight, css: getComputedStyle(c).height };
});
console.log('mini canvas info', JSON.stringify(info));
const el = await page.$('#overview-mini-sky');
if (el) await el.screenshot({ path: join(root, 'shots', 'overview-mini.png') });
await page.screenshot({ path: join(root, 'shots', 'overview-full.png') });
await browser.close();
