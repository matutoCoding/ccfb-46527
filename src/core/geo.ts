// 地磁坐标与极光椭圆模型。
//
// 说明：这是为演示与叙事标定的「简化地心偶极模型」，偶极磁极取
// (83.75°N, -82.25°E)。该组参数下：
//   漠河 (53.48N,122.35E) 磁纬 ≈ 47.7°  —— 弱/中 Kp 时椭圆在北方地平线之外，
//                                         Kp≈7 以上绿色椭圆南缘才压到本地；
//   特罗姆瑟 (69.65N,18.96E) 磁纬 ≈ 67.6° —— 位于椭圆核心，Kp 3-4 即可见；
//   北京 (39.9N,116.4E) 磁纬 ≈ 34.0°。
// 与真实 IGRF 的差异（非偶极场）不影响本系统的预报演示与可复现性。

import { clamp, deg2rad, rad2deg } from './rng';

export const EARTH_RADIUS_KM = 6371;

/** 标定偶极磁极（地理经纬度） */
export const DIPOLE_POLE = { lat: 83.75, lon: -82.25 } as const;

interface Vec3 {
  x: number; // ECEF X（经度 0、纬度 0 方向）
  y: number; // ECEF Y（经度 90°E）
  z: number; // ECEF Z（北极）
}

function geoToEcef(latDeg: number, lonDeg: number): Vec3 {
  const p = deg2rad(latDeg);
  const l = deg2rad(lonDeg);
  const cp = Math.cos(p);
  return { x: cp * Math.cos(l), y: cp * Math.sin(l), z: Math.sin(p) };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** 偶极磁北极轴单位向量（磁坐标 z'） */
export const MAG_POLE_AXIS: Vec3 = geoToEcef(DIPOLE_POLE.lat, DIPOLE_POLE.lon);

/** 向量归一化 */
function normalizeVec(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

/**
 * 磁经度 0° 的赤道基矢 x'：取地理北极 ẑ 在磁赤道平面（垂直于磁轴 z'）上的投影。
 * 这样 (x', y', z') 构成正交右手系，geoToMag / magToGeo 严格互逆。
 */
const GEO_Z_AXIS: Vec3 = { x: 0, y: 0, z: 1 };
const zProjection = dot(GEO_Z_AXIS, MAG_POLE_AXIS);
const MAG_X_AXIS: Vec3 = normalizeVec({
  x: GEO_Z_AXIS.x - zProjection * MAG_POLE_AXIS.x,
  y: GEO_Z_AXIS.y - zProjection * MAG_POLE_AXIS.y,
  z: GEO_Z_AXIS.z - zProjection * MAG_POLE_AXIS.z,
});
/** 磁东方向 y' = z' × x' */
const MAG_Y_AXIS: Vec3 = cross(MAG_POLE_AXIS, MAG_X_AXIS);

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export interface MagCoords {
  /** 磁纬度（度） */
  lat: number;
  /** 磁经度（度，-180..180） */
  lon: number;
}

/** 地理坐标 -> 偶极磁坐标 */
export function geoToMag(latDeg: number, lonDeg: number): MagCoords {
  const v = geoToEcef(latDeg, lonDeg);
  const zm = dot(v, MAG_POLE_AXIS); // sin(磁纬)
  const xm = dot(v, MAG_X_AXIS);
  const ym = dot(v, MAG_Y_AXIS);
  return {
    lat: rad2deg(Math.asin(clamp(zm, -1, 1))),
    lon: rad2deg(Math.atan2(ym, xm)),
  };
}

/** 磁坐标 -> 地理坐标（用于在地图上画椭圆带） */
export function magToGeo(magLatDeg: number, magLonDeg: number): { lat: number; lon: number } {
  const p = deg2rad(magLatDeg);
  const l = deg2rad(magLonDeg);
  const cp = Math.cos(p);
  const vm: Vec3 = {
    x: cp * Math.cos(l),
    y: cp * Math.sin(l),
    z: Math.sin(p),
  };
  // v_geo = x'*xm + y'*ym + z'*zm
  const v: Vec3 = {
    x: MAG_X_AXIS.x * vm.x + MAG_Y_AXIS.x * vm.y + MAG_POLE_AXIS.x * vm.z,
    y: MAG_X_AXIS.y * vm.x + MAG_Y_AXIS.y * vm.y + MAG_POLE_AXIS.y * vm.z,
    z: MAG_X_AXIS.z * vm.x + MAG_Y_AXIS.z * vm.y + MAG_POLE_AXIS.z * vm.z,
  };
  const lat = rad2deg(Math.asin(clamp(v.z, -1, 1)));
  const lon = rad2deg(Math.atan2(v.y, v.x));
  return { lat, lon };
}

/** 观测点本地 ENU 基（E 东, N 北, U 天）在 ECEF 中 */
export function enuBasis(latDeg: number, lonDeg: number): { E: Vec3; N: Vec3; U: Vec3 } {
  const p = deg2rad(latDeg);
  const l = deg2rad(lonDeg);
  const sp = Math.sin(p);
  const cp = Math.cos(p);
  const sl = Math.sin(l);
  const cl = Math.cos(l);
  return {
    E: { x: -sl, y: cl, z: 0 },
    N: { x: -sp * cl, y: -sp * sl, z: cp },
    U: { x: cp * cl, y: cp * sl, z: sp },
  };
}

/**
 * 磁偏角 δ：地理正北到磁北（水平方向）的夹角，东偏为正（弧度）。
 * 着色器本地磁坐标旋转使用同一值。
 */
export function magneticDeclinationRad(latDeg: number, lonDeg: number): number {
  const { E, N } = enuBasis(latDeg, lonDeg);
  const e = dot(MAG_POLE_AXIS, E);
  const n = dot(MAG_POLE_AXIS, N);
  return Math.atan2(e, n);
}

export interface OvalModel {
  kp: number;
  /** 绿色主帘幕赤道侧边界磁纬（度） */
  greenEq: number;
  /** 绿色椭圆带宽度（度） */
  greenWidth: number;
  /** 绿色主帘幕中心磁纬 */
  greenCenter: number;
  /** 绿色极侧边界 */
  greenPole: number;
  /** 红色高层弧中心磁纬（更靠赤道侧） */
  redCenter: number;
  /** 红色弧赤道侧伸展边界 */
  redEq: number;
}

/**
 * Kp -> 极光椭圆位置（演示模型，经验曲线）。
 * 数值经过标定：Kp=6 时绿色赤道缘 ≈ 52.2°（漠河 47.7 在其南侧约 4.5°，
 * 北方地平线可见帘幕）；Kp≈7.1 时绿缘到达漠河磁纬；Kp=8 时漠河进入椭圆内部。
 */
export function ovalAtKp(kp: number): OvalModel {
  const k = clamp(kp, 0, 9);
  const greenEq = 66.0 - 1.7 * k - 0.1 * k * k;
  const greenWidth = 5.0 + 0.35 * k;
  const greenCenter = greenEq + greenWidth * 0.42;
  const greenPole = greenEq + greenWidth;
  const redCenter = greenEq - 3.2 - 0.25 * k;
  const redEq = redCenter - 2.2;
  return { kp: k, greenEq, greenWidth, greenCenter, greenPole, redCenter, redEq };
}

/**
 * 观测点相对椭圆的几何态势评分输入。
 * 返回最近椭圆边缘的角距离（度，正=点在椭圆赤道侧之外）与建议方位/仰角。
 */
export interface OvalGeometry {
  magLat: number;
  magLon: number;
  declRad: number;
  oval: OvalModel;
  /** 观测点磁纬 - 绿色赤道缘磁纬；>0 表示点在椭圆南侧（椭圆在北方） */
  equatorwardOffsetDeg: number;
  /** 到最近绿色帘幕锚点的水平距离 km（沿磁子午面近似） */
  anchorDistanceKm: number;
  /** 主帘幕峰值建议仰角（度） */
  suggestedElDeg: number;
  /** 主帘幕建议方位角（度，地理方位，正北顺时针）≈ 磁偏角 */
  suggestedAzDeg: number;
  /** 几何分 0..100 */
  geoScore: number;
  /** 态势标签 */
  situation: 'overhead' | 'north-sky' | 'northern-horizon' | 'too-far' | 'poleward';
}

export function ovalGeometryForPoint(latDeg: number, lonDeg: number, kp: number): OvalGeometry {
  const mag = geoToMag(latDeg, lonDeg);
  const declRad = magneticDeclinationRad(latDeg, lonDeg);
  const oval = ovalAtKp(kp);
  const offset = mag.lat - oval.greenEq;

  // 主绿色帘幕锚点取 greenCenter；若点已在椭圆内，锚点取本地磁纬附近
  const anchorLat =
    mag.lat >= oval.greenEq && mag.lat <= oval.greenPole ? mag.lat : oval.greenCenter;
  const dLatDeg = Math.abs(mag.lat - anchorLat);
  const anchorDistanceKm = dLatDeg * (Math.PI / 180) * EARTH_RADIUS_KM;

  // 绿色发射峰值高度约 118 km；平视距离 -> 仰角
  const peakH = 118;
  const suggestedElDeg = clamp(rad2deg(Math.atan2(peakH, Math.max(anchorDistanceKm, 25))), 8, 88);
  // 帘幕沿磁纬圈延展，最近点方向为磁北 -> 地理方位 = 磁偏角
  const suggestedAzDeg = (rad2deg(declRad) + 360) % 360;

  let geoScore: number;
  let situation: OvalGeometry['situation'];
  if (mag.lat >= oval.greenEq && mag.lat <= oval.greenPole) {
    geoScore = 96;
    situation = 'overhead';
  } else if (offset > 0 && mag.lat > oval.greenPole) {
    geoScore = 45;
    situation = 'poleward';
  } else {
    // 点在椭圆赤道侧：d = 绿缘 - 点磁纬（椭圆在北方的角距离）
    const d = oval.greenEq - mag.lat;
    // 甜区 1..10 度（北方天空中低角度到高空），过远则贴地平线且弱
    geoScore = Math.round(100 * Math.exp(-(((d - 4.5) / 6.5) ** 2)));
    if (d <= 2.5) situation = 'north-sky';
    else if (d <= 12) situation = 'northern-horizon';
    else situation = 'too-far';
  }

  return {
    magLat: mag.lat,
    magLon: mag.lon,
    declRad,
    oval,
    equatorwardOffsetDeg: offset,
    anchorDistanceKm,
    suggestedElDeg,
    suggestedAzDeg,
    geoScore: clamp(geoScore, 0, 100),
    situation,
  };
}

/** ENU 方向 -> 地理方位角（度，正北 0 顺时针）与仰角（度） */
export function enuToAzEl(e: number, n: number, u: number): { azDeg: number; elDeg: number } {
  const el = rad2deg(Math.asin(clamp(u, -1, 1)));
  const az = (rad2deg(Math.atan2(e, n)) + 360) % 360;
  return { azDeg: az, elDeg: el };
}

/** 方位角/仰角（弧度）-> ENU 单位向量 */
export function azElToEnu(azRad: number, elRad: number): { e: number; n: number; u: number } {
  const ce = Math.cos(elRad);
  return { e: Math.sin(azRad) * ce, n: Math.cos(azRad) * ce, u: Math.sin(elRad) };
}
