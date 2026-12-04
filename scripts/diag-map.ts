import { geoToMag, magToGeo, ovalAtKp } from '../src/core/geo';
import { kpAt, generateSeasonDataset } from '../src/core/season';
import { SIM_NOW_MS } from '../src/core/time';

const ds = generateSeasonDataset();
const kp = kpAt(ds, SIM_NOW_MS);
const ov = ovalAtKp(kp);
const mm = geoToMag(53.482, 122.347);
console.log('kp', kp.toFixed(2), 'mohe mag', mm.lat.toFixed(1), mm.lon.toFixed(1));
for (const [name, ml] of [['greenEq', ov.greenEq], ['greenCenter', ov.greenCenter], ['greenPole', ov.greenPole], ['redCenter', ov.redCenter]] as const) {
  const g = magToGeo(ml, mm.lon);
  console.log(name, ml.toFixed(1), '-> geo', `${g.lat.toFixed(1)}N ${g.lon.toFixed(1)}E`);
}
let vis = 0;
let total = 0;
let first = '';
let last = '';
for (let mu = -180; mu <= 180; mu += 2) {
  const g = magToGeo(ov.greenEq, mu);
  const g2 = magToGeo(ov.greenPole, mu);
  total++;
  const ok = g.lat >= 46 && g.lat <= 64 && g.lon >= 113.5 && g.lon <= 129.5 &&
    g2.lat >= 46 && g2.lat <= 64 && g2.lon >= 113.5 && g2.lon <= 129.5;
  if (ok) { vis++; if (!first) first = String(mu); last = String(mu); }
}
console.log('green band visible samples', `${vis}/${total}`, 'mu range', first, last);
