/** 临时诊断：采样天空页 WebGPU 画布的网格像素颜色 + 当前渲染输入 */
import puppeteer from 'puppeteer-core';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.env.SMOKE_URL ?? 'http://127.0.0.1:4180/';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu-sandbox', '--enable-unsafe-webgpu', '--enable-features=WebGPU,WebGPUService'],
  defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 300)); });
await page.goto(URL + '#/sky', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => (window as unknown as { __auroraSky?: { mode?: string } }).__auroraSky !== undefined, { timeout: 20000 });
await page.waitForFunction(() => {
  const s = (window as unknown as { __auroraSky?: { stats?: { fps: number } } }).__auroraSky;
  return !!s?.stats && s.stats.fps > 0;
}, { timeout: 30000 });
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => document.querySelector<HTMLElement>('.seg button[data-q="high"]')?.click());
await new Promise((r) => setTimeout(r, 1800));

const data = await page.evaluate(async () => {
  const w = window as unknown as {
    __auroraSky?: {
      mode: string;
      input: { t: number; kp: number; exposureGain: number; cloud: number; mask: number; projection: string; camAz: number; camEl: number; seed: number; magLat: number; magLon: number; declRad: number };
      stats: { fps: number; scale: number; steps: number; width: number; height: number };
    };
  };
  const sky = w.__auroraSky!;
  const c = document.querySelector('#sky-canvas') as HTMLCanvasElement;
  const url = c.toDataURL('image/png');
  const img = new Image();
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = reject; img.src = url; });
  const t = document.createElement('canvas');
  t.width = c.width; t.height = c.height;
  const x = t.getContext('2d')!;
  x.drawImage(img, 0, 0);
  const W = c.width; const H = c.height;
  const N = 16;
  const cells: number[][][] = [];
  for (let gy = 0; gy < N; gy++) {
    const row: number[][] = [];
    for (let gx = 0; gx < N; gx++) {
      const sx = Math.floor((gx + 0.3) * W / N);
      const sy = Math.floor((gy + 0.3) * H / N);
      const sw = Math.max(2, Math.floor(W / N / 3));
      const sh = Math.max(2, Math.floor(H / N / 3));
      const d = x.getImageData(sx, sy, sw, sh).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 12) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      row.push([Math.round(r / n), Math.round(g / n), Math.round(b / n)]);
    }
    cells.push(row);
  }
  return { mode: sky.mode, stats: sky.stats, input: sky.input, size: [W, H], cells };
});

console.log('mode', data.mode, 'stats', JSON.stringify(data.stats), 'size', data.size);
const chars = ' .:-=+*#%@';
console.log('\n亮度图 (16x16, 上=天顶/北, 下=南):');
for (const row of data.cells) {
  let line = '';
  for (const [r, g, b] of row) {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    line += chars[Math.min(9, Math.floor((lum / 255) * 10))];
  }
  console.log(line);
}
console.log('\n色调图 (G=绿 R=暖红 B=蓝 W=亮白 D=暗):');
for (const row of data.cells) {
  let line = '';
  for (const [r, g, b] of row) {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < 24) line += ' ';
    else if (lum > 210 && Math.abs(r - g) < 40 && Math.abs(g - b) < 40) line += 'W';
    else if (g > r * 1.25 && g > b * 1.1) line += 'G';
    else if (r > g * 1.15 && r > b * 1.2) line += 'R';
    else if (b > r * 1.15 && b >= g * 0.9) line += 'B';
    else line += 'w';
  }
  console.log(line);
}
console.log('\n关键采样点 RGB（中心/上中/下中/左中/右中/四角）:');
const N = data.cells.length;
const key: Array<[string, number, number]> = [
  ['中心(天顶)', 8, 8], ['上中(北地平线)', 8, 1], ['下中(南)', 8, 15],
  ['左中(西)', 1, 8], ['右中(东)', 15, 8], ['左上', 1, 1], ['右上', 15, 1], ['左下', 1, 15], ['右下', 15, 15],
  ['上1/4', 8, 4], ['下1/4', 8, 12],
];
for (const [name, gx, gy] of key) {
  const c = data.cells[gy][gx];
  console.log(`  ${name.padEnd(14)} (${String(c[0]).padStart(3)},${String(c[1]).padStart(3)},${String(c[2]).padStart(3)})`);
}

await browser.close();
