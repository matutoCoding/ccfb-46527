/** 诊断：用 TS 参考场镜像 WGSL raymarch 积分，量化各方向累积辐射与最终 sRGB */
import { auroraAt, sheetAnchors, simTimeHours, fieldSeedForPoint } from '../src/core/auroraField';
import { ovalGeometryForPoint } from '../src/core/geo';
import { SIM_NOW_MS } from '../src/core/time';
import { LAYER } from '../src/core/types';

const point = { lat: 53.482, lon: 122.347, id: 'p-mohe-beijicun' };
const kp = 6.33;
const seed = fieldSeedForPoint(point.id);
const th = simTimeHours(SIM_NOW_MS);
const geo = ovalGeometryForPoint(point.lat, point.lon, kp);
console.log('seed', seed.toString(16), 'th', th.toFixed(2));
console.log('magLat', geo.magLat.toFixed(2), 'magLon', geo.magLon.toFixed(2), 'decl', geo.declRad.toFixed(4));
console.log('anchors at magLon:', JSON.stringify(sheetAnchors(geo.magLon, th, kp, seed)));
console.log('anchors at magLon+30:', JSON.stringify(sheetAnchors(geo.magLon + 30, th, kp, seed)));

function aces(x: number): number {
  return Math.max(0, Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
}
function march(azRad: number, elRad: number, steps = 64, k = 0.0042): [number, number, number] {
  const dU = Math.sin(elRad);
  const ce = Math.cos(elRad);
  const dE = Math.sin(azRad) * ce;
  const dN = Math.cos(azRad) * ce;
  if (dU < 0.004) return [0, 0, 0];
  const horiz = Math.hypot(dE, dN);
  const t0 = 70 / dU;
  let t1 = 520 / dU;
  t1 = Math.min(t1, 1500 / Math.max(horiz, 0.05));
  if (t1 <= t0) return [0, 0, 0];
  const ds = (t1 - t0) / steps;
  const sd = Math.sin(geo.declRad), cd = Math.cos(geo.declRad);
  const cosPhiM = Math.max(Math.cos((geo.magLat * Math.PI) / 180), 0.35);
  let acc: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    const t = t0 + (i + 0.5) * ds;
    const E = dE * t, N = dN * t, h = dU * t;
    const mN = E * sd + N * cd;
    const mE = E * cd - N * sd;
    const lam = geo.magLat + mN / 111.32;
    const mu = geo.magLon + mE / (111.32 * cosPhiM);
    const em = auroraAt(lam, mu, h, th, kp, seed, LAYER.GREEN | LAYER.RED | LAYER.BLUE);
    acc = [acc[0] + em[0] * ds * k, acc[1] + em[1] * ds * k, acc[2] + em[2] * ds * k];
  }
  return acc;
}

const dirs: Array<[string, number, number]> = [
  ['天顶', 0, Math.PI / 2],
  ['北地平 el=8°', geo.declRad, 8 * Math.PI / 180],
  ['北 el=20°', geo.declRad, 20 * Math.PI / 180],
  ['北 el=45°', geo.declRad, 45 * Math.PI / 180],
  ['南 el=20°', geo.declRad + Math.PI, 20 * Math.PI / 180],
  ['东 el=45°', Math.PI / 2, 45 * Math.PI / 180],
  ['西 el=45°', -Math.PI / 2, 45 * Math.PI / 180],
  ['北 el=60°', geo.declRad, 60 * Math.PI / 180],
];
console.log('\n方向                HDR累积(R,G,B)            ACES→gamma sRGB');
for (const [name, az, el] of dirs) {
  const acc = march(az, el);
  const srgb = acc.map((v) => Math.round(Math.pow(aces(v), 1 / 2.2) * 255));
  console.log(
    name.padEnd(16),
    `(${acc.map((v) => v.toFixed(2)).join(', ')})`.padEnd(26),
    `(${srgb.join(',')})`,
  );
}
