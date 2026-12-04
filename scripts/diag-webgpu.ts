/** 临时诊断：在真实 Chrome 中编译 SKY_WGSL，输出 WGSL 编译信息与适配器信息 */
import puppeteer from 'puppeteer-core';
import { SKY_WGSL } from '../src/render/wgsl';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.env.SMOKE_URL ?? 'http://127.0.0.1:4180/';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu-sandbox', '--enable-unsafe-webgpu', '--enable-features=WebGPU,WebGPUService'],
  defaultViewport: { width: 1280, height: 800 },
});
const page = await browser.newPage();
page.on('console', (m) => console.log(`[console.${m.type()}]`, m.text().slice(0, 800)));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2000));

const result = await page.evaluate(async (wgsl) => {
  const out: Record<string, unknown> = {};
  if (!navigator.gpu) return { error: 'navigator.gpu undefined' };
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return { error: 'requestAdapter returned null' };
  out.adapter = {
    vendor: adapter.info?.vendor,
    architecture: adapter.info?.architecture,
    device: adapter.info?.device,
    description: adapter.info?.description,
  };
  const device = await adapter.requestDevice();
  out.device = 'ok';
  const mod = device.createShaderModule({ code: wgsl });
  const info = await mod.getCompilationInfo();
  out.messages = info.messages.map((m) => ({ type: m.type, line: m.lineNum, pos: m.linePos, msg: m.message }));
  // 尝试建管线
  try {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const bgl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl] });
    device.createRenderPipeline({
      layout,
      vertex: { module: mod, entryPoint: 'vs' },
      fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    out.pipeline = 'created';
  } catch (e) {
    out.pipelineError = String(e);
  }
  return out;
}, SKY_WGSL);

console.log('\n===== WGSL DIAG RESULT =====');
console.log(JSON.stringify(result, null, 2));
await browser.close();
