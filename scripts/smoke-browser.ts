/**
 * 浏览器冒烟 / 验证脚本：npm run smoke
 * 用本机 Chrome/Edge + puppeteer-core 驱动，验证：
 *  1. 五个页面 + 总览全部渲染、无未捕获异常
 *  2. WebGPU 初始化（或 Canvas2D 降级）、适配器信息、实际 FPS
 *  3. 天空页同一静止参数两次帧哈希一致（GPU 可复现）
 *  4. 5 秒性能采样
 *  5. 截图输出到 shots/，报告写入 shots/smoke-report.json
 */
import puppeteer from 'puppeteer-core';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const shotDir = join(root, 'shots');
mkdirSync(shotDir, { recursive: true });

const URL = process.env.SMOKE_URL ?? 'http://127.0.0.1:4174/';
const BROWSER_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

async function findBrowser(): Promise<string> {
  const { existsSync } = await import('node:fs');
  for (const p of BROWSER_CANDIDATES) if (existsSync(p)) return p;
  throw new Error('未找到 Chrome / Edge 可执行文件');
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const executablePath = await findBrowser();
  console.log(`[smoke] browser: ${executablePath}`);
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--enable-unsafe-webgpu',
      '--enable-features=WebGPU,WebGPUService',
      '--window-size=1600,1000',
    ],
    defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const consoleErrors: string[] = [];
  const consoleAll: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    const text = `[${msg.type()}] ${msg.text().slice(0, 400)}`;
    consoleAll.push(text);
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 500));
  });
  page.on('pageerror', (err) => pageErrors.push(err.message.slice(0, 500)));

  const report: {
    url: string;
    browser: string;
    pages: Record<string, unknown>;
    checks: Array<{ name: string; ok: boolean; detail?: unknown }>;
    [key: string]: unknown;
  } = { url: URL, browser: executablePath, pages: {}, checks: [] };
  const check = (name: string, ok: boolean, detail?: unknown): void => {
    report.checks.push({ name, ok, detail });
    console.log(`[smoke] ${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + JSON.stringify(detail) : ''}`);
  };

  try {
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => (window as unknown as { __auroraLab?: { data?: { ready?: boolean } } }).__auroraLab?.data?.ready === true, { timeout: 60000 });
    await sleep(1200); // 启动屏淡出 + 首屏渲染
    check('应用数据初始化完成（Worker + IndexedDB + 种子照片）', true);

    // ---- 总览 ----
    await page.evaluate(() => { location.hash = '#/'; });
    await page.waitForSelector('.stat-value', { timeout: 15000 });
    await sleep(800);
    const ovStats = await page.$$eval('.stat-value', (els) => els.length);
    check('总览统计卡渲染', ovStats >= 6, { count: ovStats });
    await page.screenshot({ path: join(shotDir, '01-overview.png') });

    // ---- 观测点 ----
    await page.evaluate(() => { location.hash = '#/points'; });
    await page.waitForSelector('.map-svg', { timeout: 15000 });
    await sleep(600);
    const pointRows = await page.$$eval('.list-row', (els) => els.length);
    const mapMarkers = await page.$$eval('.map-point', (els) => els.length);
    check('观测点列表 6 条 + 地图 marker', pointRows === 6 && mapMarkers >= 4, { pointRows, mapMarkers });
    await page.screenshot({ path: join(shotDir, '02-points.png'), fullPage: true });

    // ---- 空间天气 ----
    await page.evaluate(() => { location.hash = '#/weather'; });
    await page.waitForSelector('.chart-svg rect', { timeout: 20000 });
    await sleep(1000);
    const kpBars = await page.$$eval('#kp-chart-card svg rect', (els) => els.length);
    const chartSvgs = await page.$$eval('.chart-svg', (els) => els.length);
    check('Kp 趋势图渲染（1208 柱 + 折线图）', kpBars > 1000 && chartSvgs >= 3, { kpBars, chartSvgs });
    await page.screenshot({ path: join(shotDir, '03-weather.png'), fullPage: true });

    // ---- 天空预演（核心） ----
    await page.evaluate(() => { location.hash = '#/sky'; });
    await page.waitForFunction(() => (window as unknown as { __auroraSky?: unknown }).__auroraSky !== undefined, { timeout: 20000 });
    await page.waitForFunction(
      () => {
        const s = (window as unknown as { __auroraSky?: { stats?: { fps: number } } }).__auroraSky;
        return !!s?.stats && s.stats.fps > 0;
      },
      { timeout: 30000 },
    );
    await sleep(1500);
    // 切到固定高画质：冻结自适应缩放/步进，保证帧哈希比对不受分辨率调整影响
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('.seg button[data-q="high"]')?.click();
    });
    await sleep(1500);
    const skyInfo = await page.evaluate(async () => {
      const w = window as unknown as {
        __auroraSky?: {
          mode: string;
          stats: { fps: number; frameMs: number; scale: number; steps: number; tier: string; width: number; height: number };
          hash: () => Promise<{ hash: string; bytes: number }>;
          benchmark: (ms: number) => Promise<unknown>;
        };
        navigator: Navigator & { gpu?: { requestAdapter: () => Promise<{ info?: { vendor?: string; architecture?: string; device?: string; description?: string } } | null> } };
      };
      const sky = w.__auroraSky!;
      let adapter: unknown = null;
      try {
        const a = await w.navigator.gpu?.requestAdapter();
        adapter = a?.info ?? null;
      } catch (e) { adapter = String(e); }
      const h1 = await sky.hash();
      await new Promise((r) => setTimeout(r, 400));
      const h2 = await sky.hash();
      await new Promise((r) => setTimeout(r, 400));
      const h3 = await sky.hash();
      return {
        mode: sky.mode,
        stats: sky.stats,
        adapter,
        hashA: h1.hash, hashB: h2.hash, hashC: h3.hash,
        hashEqual: h1.hash === h2.hash && h2.hash === h3.hash,
        bytes: h1.bytes,
      };
    });
    report.sky = skyInfo;
    check('天空渲染器启动', skyInfo.mode === 'webgpu' || skyInfo.mode === 'canvas2d', { mode: skyInfo.mode, adapter: skyInfo.adapter });
    check('渲染循环产出 FPS 统计', (skyInfo.stats?.fps ?? 0) > 0, skyInfo.stats);
    check('同参数帧哈希两次一致（GPU/2D 可复现）', skyInfo.hashEqual, { a: skyInfo.hashA, b: skyInfo.hashB, bytes: skyInfo.bytes });
    await page.screenshot({ path: join(shotDir, '04-sky.png') });

    // 性能采样（真机 RTX 3060 上的参考数据）
    const bench = await page.evaluate(() =>
      (window as unknown as { __auroraSky: { benchmark: (ms: number) => Promise<unknown> } }).__auroraSky.benchmark(4000),
    );
    report.benchmark = bench;
    console.log('[smoke] benchmark =', JSON.stringify(bench));
    check('性能采样完成且平均 FPS ≥ 30（自动画质下）', (bench as { avgFps?: number }).avgFps !== undefined && (bench as { avgFps: number }).avgFps >= 30, bench);
    await page.screenshot({ path: join(shotDir, '05-sky-after-bench.png') });

    // ---- 行程规划 ----
    await page.evaluate(() => { location.hash = '#/plan'; });
    await page.waitForSelector('.night-card', { timeout: 30000 });
    await sleep(1500); // 曲线 Worker
    const nightCards = await page.$$eval('.night-card', (els) => els.length);
    const rings = await page.$$eval('.score-ring', (els) => els.length);
    check('行程页 7 张夜卡 + 评分环', nightCards === 7 && rings >= 7, { nightCards, rings });
    await page.screenshot({ path: join(shotDir, '06-plan.png'), fullPage: true });

    // ---- 历史 ----
    await page.evaluate(() => { location.hash = '#/history'; });
    await page.waitForSelector('.obs-card', { timeout: 15000 });
    await sleep(1200);
    const obsCards = await page.$$eval('.obs-card', (els) => els.length);
    const compareImgs = await page.$$eval('.compare-wrap img', (els) => els.length);
    check('历史页 8 条记录 + 对比图', obsCards === 8 && compareImgs === 2, { obsCards, compareImgs });
    await page.screenshot({ path: join(shotDir, '07-history.png'), fullPage: true });

    // ---- 交互：天空页图层开关不报错 ----
    await page.evaluate(() => { location.hash = '#/sky'; });
    await page.waitForFunction(() => (window as unknown as { __auroraSky?: unknown }).__auroraSky !== undefined, { timeout: 20000 });
    await sleep(800);
    const layerOk = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll<HTMLElement>('.layer-toggle'));
      btns[0]?.click(); // 关绿色
      btns[0]?.click(); // 开回
      return btns.length === 8;
    });
    check('图层开关 8 个且可切换', layerOk);

    report.consoleErrors = consoleErrors;
    report.consoleAll = consoleAll.slice(-80);
    report.pageErrors = pageErrors;
    const shaderErrors = [...consoleErrors, ...pageErrors, ...consoleAll.filter((l) => /WGSL|ShaderModule|uncaptured|WebGPU.*error/i.test(l))]
      .filter((e, i, arr) => arr.indexOf(e) === i)
      .filter((e) => !/powerPreference/i.test(e));
    check('无 WebGPU/WGSL/页面异常', pageErrors.length === 0 && shaderErrors.length === 0, { pageErrors, shaderErrors: shaderErrors.slice(0, 8) });
  } catch (err) {
    report.fatal = err instanceof Error ? err.stack ?? err.message : String(err);
    report.consoleErrors = consoleErrors;
    report.pageErrors = pageErrors;
    console.error('[smoke] FATAL', err);
    try { await page.screenshot({ path: join(shotDir, '99-error.png'), fullPage: true }); } catch { /* ignore */ }
  } finally {
    writeFileSync(join(shotDir, 'smoke-report.json'), JSON.stringify(report, null, 2), 'utf8');
    await browser.close();
  }

  const failed = report.checks.filter((c) => !c.ok).length;
  console.log(`\n[smoke] ${report.checks.length - failed}/${report.checks.length} checks passed`);
  if (report.fatal || failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(2); });
