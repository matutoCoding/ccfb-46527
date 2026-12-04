/**
 * 核心逻辑校验（Node + tsx 运行：npm run verify）
 * 覆盖：数据集确定性、冬季数据完整性、地磁标定、椭圆模型、
 *       形态指纹可复现性、今夜预报评分与「Kp 高但云多→低分」叙事、导入解析。
 */
import { generateSeasonDataset, kpAt, localWeatherAt } from '../src/core/season';
import { geoToMag, ovalAtKp, ovalGeometryForPoint, magneticDeclinationRad } from '../src/core/geo';
import { fieldFingerprint, fieldSeedForPoint } from '../src/core/auroraField';
import { computeNightWindow } from '../src/core/forecast';
import { parseImport, IMPORT_TEMPLATE_CSV } from '../src/core/importData';
import { exposureGain, CAMERA_PRESETS } from '../src/core/camera';
import { SIM_NOW_MS, dateKeyLocal } from '../src/core/time';
import { DEFAULT_POINTS } from '../src/core/seed';
import type { GeoPoint } from '../src/core/types';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function approx(a: number, b: number, eps = 1): boolean {
  return Math.abs(a - b) <= eps;
}

console.log('\n[1] 冬季数据集生成与确定性');
const ds1 = generateSeasonDataset(123);
const ds2 = generateSeasonDataset(456);
check('两次生成（createdAt 不同）序列完全一致', JSON.stringify({ kp: ds1.kp, wind: ds1.wind, storms: ds1.storms }) === JSON.stringify({ kp: ds2.kp, wind: ds2.wind, storms: ds2.storms }));
check('Kp 记录数 = 151 天 × 8 = 1208', ds1.kp.length === 1208, `got ${ds1.kp.length}`);
check('风场记录数 = 151 天 × 24 = 3624', ds1.wind.length === 3624, `got ${ds1.wind.length}`);
check('Kp 全部在 0..9', ds1.kp.every((r) => r.kp >= 0 && r.kp <= 9));
check('标定磁暴 9 个', ds1.storms.length === 9, `got ${ds1.storms.length}`);
const kpNow = kpAt(ds1, SIM_NOW_MS);
check('场景现在（2026-12-05 20:00 北京）Kp 在活动段 4..7', kpNow >= 4 && kpNow <= 7, `Kp=${kpNow.toFixed(2)}`);
const stormC = ds1.storms[2];
check('扑空夜 H8 对齐 Storm C 峰值 Kp 7.7', stormC.peakKp === 7.7, `${stormC.note.slice(0, 24)}…`);

console.log('\n[2] 地磁标定（演示偶极模型）');
const mohe = DEFAULT_POINTS[0];
const tromso = DEFAULT_POINTS.find((p) => p.id === 'p-tromso')!;
const beijing: GeoPoint = { ...mohe, id: 'bj', name: '北京', lat: 39.9, lon: 116.4 };
const mM = geoToMag(mohe.lat, mohe.lon);
const mT = geoToMag(tromso.lat, tromso.lon);
const mB = geoToMag(beijing.lat, beijing.lon);
check('漠河磁纬 ≈ 47.7°（46..49）', approx(mM.lat, 47.7, 1.2), `${mM.lat.toFixed(2)}°`);
check('特罗姆瑟磁纬 ≈ 67.6°（66..69）', approx(mT.lat, 67.6, 1.2), `${mT.lat.toFixed(2)}°`);
check('北京磁纬 ≈ 34°（32..36）', approx(mB.lat, 34, 1.5), `${mB.lat.toFixed(2)}°`);
const decl = (magneticDeclinationRad(mohe.lat, mohe.lon) * 180) / Math.PI;
check('漠河磁偏角接近正北（-8°..+12°，标定模型自洽）', decl > -8 && decl < 12, `${decl.toFixed(2)}°`);

console.log('\n[3] Kp -> 椭圆位置叙事');
const o6 = ovalAtKp(6);
const o8 = ovalAtKp(8);
check('Kp6 绿色赤道缘 ≈ 52°（漠河在其南侧，北方见帘）', approx(o6.greenEq, 52.2, 1.5), `${o6.greenEq.toFixed(1)}°`);
check('Kp8 绿色赤道缘南压到漠河磁纬以南（点进入椭圆）', o8.greenEq < mM.lat && o8.greenPole > mM.lat, `edge=${o8.greenEq.toFixed(1)} pole=${o8.greenPole.toFixed(1)} 漠河=${mM.lat.toFixed(1)}`);
const g6 = ovalGeometryForPoint(mohe.lat, mohe.lon, 6);
const g8 = ovalGeometryForPoint(mohe.lat, mohe.lon, 8);
check('Kp6 漠河态势 = northern-horizon / north-sky', ['northern-horizon', 'north-sky'].includes(g6.situation), g6.situation);
check('Kp8 漠河态势 = overhead', g8.situation === 'overhead', g8.situation);
check('建议方位 ≈ 磁偏角（近正北 350°..12°）', g6.suggestedAzDeg < 12 || g6.suggestedAzDeg > 350, `${g6.suggestedAzDeg.toFixed(1)}°`);

console.log('\n[4] 形态可复现性（同一时刻同一地点）');
const seed = fieldSeedForPoint(mohe.id);
const fp1 = fieldFingerprint({ seed, tMs: SIM_NOW_MS, kp: kpNow, magLat: mM.lat, magLon: mM.lon });
const fp2 = fieldFingerprint({ seed, tMs: SIM_NOW_MS, kp: kpNow, magLat: mM.lat, magLon: mM.lon });
check('同参数指纹完全一致', fp1.hash === fp2.hash && JSON.stringify(fp1.profile) === JSON.stringify(fp2.profile), `hash=${fp1.hash}`);
const fp3 = fieldFingerprint({ seed, tMs: SIM_NOW_MS + 3600_000, kp: kpNow, magLat: mM.lat, magLon: mM.lon });
check('时间 +1h 形态发生变化（帘幕舞动）', fp3.hash !== fp1.hash);
const seedOther = fieldSeedForPoint(tromso.id);
const fp4 = fieldFingerprint({ seed: seedOther, tMs: SIM_NOW_MS, kp: kpNow, magLat: mT.lat, magLon: mT.lon });
check('不同观测点种子/磁坐标 -> 不同形态', fp4.hash !== fp1.hash);
check('指纹为 8 位十六进制', /^[0-9A-F]{8}$/.test(fp1.hash), fp1.hash);

console.log('\n[5] 今夜预报与「Kp 陷阱」叙事');
const tonightKey = dateKeyLocal(SIM_NOW_MS);
const wTonight = computeNightWindow(mohe, tonightKey, ds1);
console.log(`    今夜 ${tonightKey}: score=${wTonight.score} 窗口=${new Date(wTonight.bestStart + 8 * 3600e3).toISOString().slice(11, 16)}–${new Date(wTonight.bestEnd + 8 * 3600e3).toISOString().slice(11, 16)} 北京`);
console.log(`    分量:`, wTonight.components, `云量=${wTonight.avgCloud}% Kp峰=${wTonight.peakKp} 方位=${wTonight.azDeg}°`);
check('今夜综合评分 >= 62（晴窗+活动）', wTonight.score >= 62, `score=${wTonight.score}`);
const spanMin = (wTonight.bestEnd - wTonight.bestStart) / 60000;
check('最佳时段为紧凑核心窗（3h..4h）', spanMin >= 180 && spanMin <= 240, `span=${spanMin.toFixed(0)}min`);
check('最佳时段落在夜间 18:00–06:00（北京）',
  (() => { const h = new Date(wTonight.peakAt + 8 * 3600e3).getUTCHours(); return h >= 18 || h < 6; })(),
  `peak 北京小时=${new Date(wTonight.peakAt + 8 * 3600e3).getUTCHours()}`);
const h8Key = '2026-12-03';
const wH8 = computeNightWindow(mohe, h8Key, ds1);
console.log(`    扑空夜 ${h8Key}: score=${wH8.score} 云量=${wH8.avgCloud}% Kp峰=${wH8.peakKp}`);
check('H8 夜 Kp 峰值 >= 7.5（导游只看 Kp 会出发）', wH8.peakKp >= 7.5, `peakKp=${wH8.peakKp}`);
check('H8 夜平均云量 >= 75%（云系覆盖）', wH8.avgCloud >= 75, `cloud=${wH8.avgCloud}%`);
check('H8 夜评分显著低于今夜（云量否决生效）', wH8.score < wTonight.score - 15, `H8=${wH8.score} vs tonight=${wTonight.score}`);
const cloudTonight = localWeatherAt(mohe, wTonight.peakAt).cloud;
check('今夜峰值时刻云量 < 40%（高压晴窗）', cloudTonight < 0.4, `cloud=${(cloudTonight * 100).toFixed(0)}%`);

console.log('\n[6] 导入解析');
const imp = parseImport(IMPORT_TEMPLATE_CSV, 'template.csv');
check('CSV 模板解析出 3 条 Kp', imp.kpCount === 3, `kp=${imp.kpCount}`);
check('CSV 模板解析出 3 条风场', imp.windCount === 3, `wind=${imp.windCount}`);
const jsonImp = parseImport(JSON.stringify({ kp: [{ time: '2026-12-05T20:00:00+08:00', kp: 6.1 }], wind: [{ time: '2026-12-05T20:00:00+08:00', speed: 500, bz: -9 }] }), 'x.json');
check('JSON 导入成功', jsonImp.kpCount === 1 && jsonImp.windCount === 1);
check('北京时间字符串正确转 UTC（20:00+08 -> 12:00Z）', jsonImp.dataset.kp[0].t === Date.UTC(2026, 11, 5, 12), new Date(jsonImp.dataset.kp[0].t).toISOString());

console.log('\n[7] 相机曝光模型');
const gainEye = exposureGain(CAMERA_PRESETS['eye']);
const gainDslr = exposureGain(CAMERA_PRESETS['dslr-wide']);
const gainPhoneAuto = exposureGain(CAMERA_PRESETS['phone-auto']);
check('裸眼增益 ≈ 1.0', approx(gainEye, 1, 0.15), gainEye.toFixed(2));
check('单反长曝增益 > 裸眼', gainDslr > gainEye * 1.5, `${gainDslr.toFixed(2)}`);
check('手机自动参数增益 << 1（易欠曝）', gainPhoneAuto < 0.15, gainPhoneAuto.toFixed(3));

console.log('\n[8] 地图视野几何抽查');
for (const [lat, lon, label] of [[53.482, 122.347, '北极村'], [53.552, 123.335, '北红村'], [50.783, 121.525, '根河']] as const) {
  const p = projectForCheck(lat, lon);
  const inside = p.x > 40 && p.x < 860 && p.y > 40 && p.y < 580;
  check(`${label} 落在地图视野内`, inside, `x=${p.x.toFixed(0)} y=${p.y.toFixed(0)}`);
}

function projectForCheck(lat: number, lon: number): { x: number; y: number } {
  const MAP = { lonMin: 117.5, lonMax: 125.5, latMin: 49.5, latMax: 57.5, W: 900, H: 620, M: 40 };
  const iw = MAP.W - MAP.M * 2;
  const ih = MAP.H - MAP.M * 2;
  return {
    x: MAP.M + ((lon - MAP.lonMin) / (MAP.lonMax - MAP.lonMin)) * iw,
    y: MAP.M + (1 - (lat - MAP.latMin) / (MAP.latMax - MAP.latMin)) * ih,
  };
}

console.log(`\n${failures === 0 ? '✅ 全部校验通过' : `❌ ${failures} 项失败`}\n`);
process.exit(failures === 0 ? 0 : 1);
