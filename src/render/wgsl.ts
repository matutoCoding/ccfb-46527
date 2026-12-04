// WebGPU WGSL 着色器：全天空极光体渲染（单 pass 全屏三角形）。
//
// 渲染管线：
//   1. 鱼眼等距投影（全天空）或透视投影（可拖拽环视）生成光线
//   2. 夜空渐变 / 太阳暮光 / 确定性星场 / 月亮圆盘与光晕
//   3. 极光帘幕体积 raymarch：磁坐标转换 -> 与 auroraField.ts 同构的
//      hash3i/valueNoise/fbm -> 椭圆锚点波浪 -> 绿/红/蓝分层密度
//   4. 程序化云层（遮挡 + 极光映云）、城市光污染地平线辉光、
//      确定性树线/雪地剪影
//   5. 相机曝光增益 -> ACES tonemap -> 高感颗粒 -> 暗角 -> 抖动 -> gamma
//
// 确定性保证：所有形态项只依赖 uniform 中的仿真时刻 u.time_seed.x、
// 场种子 u.time_seed.y（由观测点 id 派生）与参数；无帧号、无随机、无墙钟。
// 同一 uniform 输入 => 逐像素相同输出。

export const SKY_WGSL = /* wgsl */ `
struct Uniforms {
  res: vec4f,        // xy: 画布物理像素宽高
  time_seed: vec4f,  // x: 仿真时间(自季节起点小时), y: 场种子 u32 的 f32 位模式, z: Kp, w: 步进数
  geo: vec4f,        // x: 磁偏角(rad), y: 观测点磁纬(deg), z: 观测点磁经(deg), w: 投影(0鱼眼/1透视)
  cam: vec4f,        // x: 透视方位角(rad), y: 透视仰角(rad), z: tan(垂直半FOV), w: 保留
  env: vec4f,        // x: 云量0..1, y: 月照明0..1, z: 月方位(rad), w: 月仰角(rad)
  env2: vec4f,       // x: 太阳方位(rad), y: 太阳仰角(rad), z: Bortle 1..9, w: 图层掩码(整数f32)
  post: vec4f,       // x: 曝光增益, y: 颗粒强度0..1, z: 保留, w: 保留
  qual: vec4f,       // x: 渲染缩放, y: 保留, z: 保留, w: 保留
};

@group(0) @binding(0) var<uniform> u: Uniforms;

// ---------------------------------------------------------------- 确定性哈希
// 与 src/core/noise.ts hash3i 逐运算对应（u32 回绕 == Math.imul 低 32 位）
fn hash3i(ix: i32, iy: i32, iz: i32, seed: u32) -> f32 {
  var n: u32 =
    bitcast<u32>(ix) * 374761393u +
    bitcast<u32>(iy) * 668265263u +
    bitcast<u32>(iz) * 2147483647u +
    seed * 2246822519u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  n = n ^ (n >> 16u);
  return f32(n) / 4294967296.0;
}

fn quintic(t: f32) -> f32 {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

fn vnoise3(x: f32, y: f32, z: f32, seed: u32) -> f32 {
  let xi = i32(floor(x));
  let yi = i32(floor(y));
  let zi = i32(floor(z));
  let xf = x - floor(x);
  let yf = y - floor(y);
  let zf = z - floor(z);
  let uu = quintic(xf);
  let vv = quintic(yf);
  let ww = quintic(zf);

  let c000 = hash3i(xi,     yi,     zi,     seed);
  let c100 = hash3i(xi + 1, yi,     zi,     seed);
  let c010 = hash3i(xi,     yi + 1, zi,     seed);
  let c110 = hash3i(xi + 1, yi + 1, zi,     seed);
  let c001 = hash3i(xi,     yi,     zi + 1, seed);
  let c101 = hash3i(xi + 1, yi,     zi + 1, seed);
  let c011 = hash3i(xi,     yi + 1, zi + 1, seed);
  let c111 = hash3i(xi + 1, yi + 1, zi + 1, seed);

  let x00 = mix(c000, c100, uu);
  let x10 = mix(c010, c110, uu);
  let x01 = mix(c001, c101, uu);
  let x11 = mix(c011, c111, uu);
  let y0 = mix(x00, x10, vv);
  let y1 = mix(x01, x11, vv);
  return mix(y0, y1, ww);
}

fn fbm3(x: f32, y: f32, z: f32, seed: u32, octaves: i32) -> f32 {
  var amp = 0.5;
  var freq = 1.0;
  var sum = 0.0;
  var norm = 0.0;
  for (var o: i32 = 0; o < octaves; o = o + 1) {
    sum = sum + amp * vnoise3(x * freq, y * freq, z * freq, seed + u32(o) * 1013u);
    norm = norm + amp;
    amp = amp * 0.5;
    freq = freq * 2.03;
  }
  return clamp(sum / norm, 0.0, 1.0);
}

fn fbm2(x: f32, y: f32, seed: u32) -> f32 {
  return fbm3(x, y, 0.371, seed, 5);
}

fn gauss(x: f32, sigma: f32) -> f32 {
  return exp(-(x * x) / (2.0 * sigma * sigma));
}

fn azElDir(az: f32, el: f32) -> vec3f {
  let ce = cos(el);
  return vec3f(sin(az) * ce, cos(az) * ce, sin(el));
}

// ---------------------------------------------------------------- 极光场（镜像 auroraField.ts）
fn anchorWave(mu: f32, th: f32, seed: u32, which: i32) -> f32 {
  if (which == 0) {
    let n = fbm3(mu * 0.10, th * 0.10, 1.3, seed, 2);
    return (n - 0.5) * 4.4;
  }
  let n = fbm3(mu * 0.13 + 5.2, th * 0.08 + 2.0, 4.1, seed + 9u, 2);
  return (n - 0.5) * 5.2;
}

// Kp -> 椭圆边界（与 geo.ts ovalAtKp 相同）
fn greenEqLat(kp: f32) -> f32 {
  return 66.0 - 1.7 * kp - 0.1 * kp * kp;
}
fn greenWidthKp(kp: f32) -> f32 {
  return 5.0 + 0.35 * kp;
}

fn auroraAt(lamDeg: f32, muDeg: f32, hKm: f32, th: f32, kp: f32, seed: u32, mask: u32) -> vec3f {
  let gEq = greenEqLat(kp);
  let gW = greenWidthKp(kp);
  let gCenter = gEq + gW * 0.42;
  let redCenter = gEq - 3.2 - 0.25 * kp;

  let greenMain = gCenter + anchorWave(muDeg, th, seed, 0) * 1.6;
  let greenSecondary = gCenter + 3.4 + anchorWave(muDeg, th, seed + 0u, 1) * 2.2;
  let redArc = redCenter + anchorWave(muDeg + 30.0, th, seed + 31u, 1) * 1.0;

  var col = vec3f(0.0);

  // 主绿色帘幕（557.7nm，峰值约 120km，底部 106km 左右有明亮下缘）
  if ((mask & 1u) != 0u) {
    let gLat = gauss(lamDeg - greenMain, 0.42);
    let hProf = gauss(hKm - 122.0, 30.0);
    let fringe = gauss(hKm - 106.0, 9.0) * 1.15;
    // 垂直丝状射线：磁经向高频、随高度缓变、随时间漂移；锐化后形成清晰帘丝
    let rayN = pow(fbm3(muDeg * 3.4, hKm * 0.012 + th * 0.06, th * 0.30, seed + 13u, 2), 2.1);
    let fold = 0.5 + 0.5 * fbm3(muDeg * 0.5, hKm * 0.01, th * 0.09, seed + 3u, 2);
    let dens = gLat * (hProf + fringe) * (0.22 + 1.15 * rayN) * fold;
    col += vec3f(0.12, 1.0, 0.45) * (dens * 3.0);

    let gLat2 = gauss(lamDeg - greenSecondary, 0.8);
    let hProf2 = gauss(hKm - 140.0, 46.0);
    let ray2 = pow(fbm3(muDeg * 1.7 + 11.0, hKm * 0.007 + th * 0.04, th * 0.2, seed + 17u, 2), 1.5);
    let dens2 = gLat2 * hProf2 * (0.3 + 0.8 * ray2) * 0.6;
    col += vec3f(0.12, 0.95, 0.45) * (dens2 * 2.0);

    let bandG = gauss(lamDeg - gCenter, gW * 0.9);
    let glowG = bandG * gauss(hKm - 140.0, 90.0) * 0.1;
    col += vec3f(0.1, 1.0, 0.4) * (glowG * 1.5);
  }

  // 蓝紫底部
  if ((mask & 4u) != 0u) {
    let gLat = gauss(lamDeg - greenMain, 0.7);
    let blueProf = gauss(hKm - 92.0, 10.0);
    let rayN = fbm3(muDeg * 2.6, hKm * 0.02 + th * 0.06, th * 0.3, seed + 41u, 2);
    let db = gLat * blueProf * rayN * 1.1;
    col += vec3f(0.30, 0.25, 1.0) * (db * 1.4);
  }

  // 红色高层弧
  if ((mask & 2u) != 0u) {
    let gR = gauss(lamDeg - redArc, 1.25);
    let hR = gauss(hKm - 285.0, 72.0);
    let capR = gauss(hKm - 385.0, 105.0) * 0.25;
    let rayR = pow(fbm3(muDeg * 1.3, hKm * 0.006 + th * 0.03, th * 0.18, seed + 27u, 2), 1.5);
    let densR = gR * (hR + capR) * (0.45 + 0.75 * rayR);
    // 630nm 红层呈较平滑的弧状辉光，发射克制，避免高仰角整盘暖白
    col += vec3f(1.0, 0.16, 0.07) * (densR * 0.32);

    let bandR = gauss(lamDeg - redCenter, 3.6);
    let glowR = bandR * gauss(hKm - 310.0, 110.0) * 0.07;
    col += vec3f(1.0, 0.13, 0.06) * (glowR * 0.4);
  }

  return col;
}

// ---------------------------------------------------------------- 光线 / 投影
// 返回 xyz = ENU 单位方向；w = 是否在鱼眼圆盘内
fn rayForPixel(fp: vec2f) -> vec4f {
  let res = u.res.xy;
  let c = vec2f(fp.x, res.y - fp.y);
  let center = res * 0.5;
  let R = 0.5 * min(res.x, res.y);
  let q = (c - center) / R;

  if (u.geo.w < 0.5) {
    let rho = length(q);
    if (rho > 1.0) {
      return vec4f(0.0, 0.0, -1.0, 0.0);
    }
    let el = (1.0 - clamp(rho, 0.0, 1.0)) * 1.5707963;
    let az = atan2(q.x, q.y);
    return vec4f(azElDir(az, el), 1.0);
  }

  let aspect = res.x / res.y;
  let ndc = (c - center) / (0.5 * res.y);
  let tanHalf = u.cam.z;
  let f = azElDir(u.cam.x, u.cam.y);
  let r = normalize(vec3f(f.y, -f.x, 0.0));
  let up = cross(r, f);
  let d = normalize(f + r * (ndc.x * tanHalf * aspect) + up * (ndc.y * tanHalf));
  return vec4f(d, 1.0);
}

// ---------------------------------------------------------------- 天空背景
fn skyBackground(d: vec3f) -> vec3f {
  let sunDir = azElDir(u.env2.x, u.env2.y);
  let day = smoothstep(-0.12, 0.10, u.env2.y);
  let el = asin(clamp(d.z, -1.0, 1.0));
  let hFrac = clamp(el / 1.5707963, 0.0, 1.0);

  let night = mix(vec3f(0.028, 0.055, 0.115), vec3f(0.010, 0.018, 0.045), pow(hFrac, 0.65));
  let dayc = mix(vec3f(0.52, 0.66, 0.84), vec3f(0.16, 0.34, 0.60), pow(hFrac, 0.55));
  var c = mix(night, dayc, day);

  // 日出日落暖色辉光
  let sunDot = clamp(dot(d, sunDir), -1.0, 1.0);
  let tw = smoothstep(0.28, 0.0, abs(u.env2.y));
  c += vec3f(1.0, 0.42, 0.16) * pow(max(sunDot, 0.0), 6.0) * 0.55 * tw;
  c += vec3f(1.0, 0.5, 0.22) * pow(max(sunDot, 0.0), 2.0) * 0.12 * tw;

  // 月光环境提亮
  let moonUp = max(sin(u.env.w), 0.0);
  c += vec3f(0.42, 0.52, 0.78) * u.env.y * moonUp * 0.16;
  return c;
}

// ---------------------------------------------------------------- 星场
fn stars(d: vec3f, th: f32, nightFactor: f32, moonWash: f32) -> vec3f {
  if (d.z <= 0.02 || nightFactor <= 0.01) {
    return vec3f(0.0);
  }
  let az = atan2(d.x, d.y);
  let el = asin(clamp(d.z, -1.0, 1.0));
  let g = vec2f(az * 26.0, el * 42.0);
  let cell = floor(g);
  let f = fract(g);
  var acc = vec3f(0.0);

  let h = hash3i(i32(cell.x), i32(cell.y), 11, 777u);
  if (h > 0.895) {
    let sx = hash3i(i32(cell.x), i32(cell.y), 21, 777u);
    let sy = hash3i(i32(cell.x), i32(cell.y), 31, 777u);
    let starPos = vec2f(sx, sy) * 0.8 + 0.1;
    let dist = length(f - starPos);
    let bright = pow(hash3i(i32(cell.x), i32(cell.y), 41, 777u), 3.0);
    let tw = 0.72 + 0.28 * sin(th * 5.0 + h * 40.0);
    let s = smoothstep(0.10, 0.0, dist) * (0.22 + 0.78 * bright) * tw;
    let tintH = hash3i(i32(cell.x), i32(cell.y), 51, 777u);
    let tint = mix(vec3f(0.68, 0.80, 1.0), vec3f(1.0, 0.90, 0.72), tintH);
    acc += tint * s * 1.5;
  }

  // 淡淡银河带（倾斜平面上的 fBm）
  let mw = fbm3(az * 3.0 + 4.0, el * 6.0, 2.2, 31337u, 4);
  let band = exp(-pow((el - 0.55 + 0.25 * sin(az * 1.3)) / 0.32, 2.0));
  acc += vec3f(0.55, 0.62, 0.85) * mw * band * 0.05;

  return acc * nightFactor * (1.0 - moonWash * 0.75);
}

// ---------------------------------------------------------------- 月亮
fn moon(d: vec3f) -> vec3f {
  let mdir = azElDir(u.env.z, u.env.w);
  let md = acos(clamp(dot(d, mdir), -1.0, 1.0));
  let radius = 0.0115;
  let disc = smoothstep(radius + 0.0025, radius - 0.0015, md);
  let illum = u.env.y;
  let body = vec3f(0.92, 0.95, 1.0) * (0.16 + 0.84 * illum);
  var c = body * disc * 1.7;
  c += vec3f(0.55, 0.65, 0.92) * exp(-md * 52.0) * illum * 0.55;
  return c;
}

// ---------------------------------------------------------------- 云层
fn cloudLayer(d: vec3f, th: f32) -> vec4f {
  if (d.z <= 0.02) {
    return vec4f(0.018, 0.026, 0.05, 0.0);
  }
  let hc = 3.2;
  let tc = hc / d.z;
  let P = d * tc;
  let n = fbm2(P.x * 0.18 + th * 0.015, P.y * 0.18 - th * 0.01, 505u);
  let cover = clamp(u.env.x, 0.0, 1.0);
  let thr = mix(0.80, 0.28, cover);
  let dens = smoothstep(thr, thr + 0.22, n);
  let cov = clamp(dens * (0.3 + 0.7 * cover), 0.0, 1.0) * smoothstep(0.0, 0.08, d.z);

  let moonUp = max(sin(u.env.w), 0.0);
  let moonLit = u.env.y * moonUp;
  var rgb = mix(vec3f(0.016, 0.024, 0.048), vec3f(0.10, 0.125, 0.19), moonLit * 0.9);
  // 云顶微光（来自天光）
  rgb += vec3f(0.02, 0.05, 0.05) * (1.0 - cov) * 0.0;
  return vec4f(rgb, cov * 0.95);
}

// ---------------------------------------------------------------- 城市光
fn cityGlow(d: vec3f) -> vec3f {
  let bortle01 = clamp((u.env2.z - 1.0) / 8.0, 0.0, 1.0);
  let el = asin(clamp(d.z, -1.0, 1.0));
  let band = exp(-max(el, 0.0) * 7.0);
  return vec3f(1.0, 0.52, 0.22) * band * bortle01 * 0.32;
}

// ---------------------------------------------------------------- 地面 / 树线
fn groundLayer(d: vec3f, th: f32, seed: u32) -> vec4f {
  let el = asin(clamp(d.z, -1.0, 1.0));
  let az = atan2(d.x, d.y);
  let treeH = 0.010 + 0.022 * fbm2(az * 22.0, 3.7, seed ^ 0x5151u);
  let a = 1.0 - smoothstep(treeH - 0.006, treeH + 0.006, el);
  let snowN = fbm2(az * 38.0, el * 90.0 + 4.0, seed ^ 0x7777u);
  var rgb = mix(vec3f(0.010, 0.014, 0.012), vec3f(0.045, 0.060, 0.085), snowN * 0.8);
  return vec4f(rgb, a);
}

// ---------------------------------------------------------------- 极光体积步进
fn raymarchAurora(d: vec3f, th: f32, kp: f32, seed: u32, mask: u32) -> vec3f {
  let dU = d.z;
  if (dU < 0.004) {
    return vec3f(0.0);
  }
  let horiz = length(d.xy);
  let t0 = 70.0 / dU;
  var t1 = 520.0 / dU;
  let maxPath = 1500.0 / max(horiz, 0.05);
  t1 = min(t1, maxPath);
  if (t1 <= t0) {
    return vec3f(0.0);
  }
  let steps = u32(u.time_seed.w + 0.5);
  let ds = (t1 - t0) / f32(steps);
  let delta = u.geo.x;
  let sd = sin(delta);
  let cd = cos(delta);
  let phiM = u.geo.y * 0.0174532925;
  let cosPhiM = max(cos(phiM), 0.35);

  var acc = vec3f(0.0);
  for (var i: u32 = 0u; i < 80u; i = i + 1u) {
    if (i >= steps) {
      break;
    }
    let t = t0 + (f32(i) + 0.5) * ds;
    let P = d * t;
    let h = P.z;
    let mN = P.x * sd + P.y * cd;
    let mE = P.x * cd - P.y * sd;
    let lam = u.geo.y + mN / 111.32;
    let mu = u.geo.z + mE / (111.32 * cosPhiM);
    let em = auroraAt(lam, mu, h, th, kp, seed, mask);
    // 积分增益标定：使帘幕核心 HDR 累积约 2-4（ACES 后饱和有色），
    // 弥漫尾光保持 0.1-0.6，避免整盘泛白。
    acc += em * ds * 0.0042;
  }
  return acc;
}

// ---------------------------------------------------------------- tonemap
fn aces(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

// ---------------------------------------------------------------- 顶点
struct VsOut {
  @builtin(position) pos: vec4f,
};

@vertex fn vs(@builtin(vertex_index) vi: u32) -> VsOut {
  var pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VsOut;
  o.pos = vec4f(pts[vi], 0.0, 1.0);
  return o;
}

// ---------------------------------------------------------------- 片元
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let ray4 = rayForPixel(fp.xy);
  let d = ray4.xyz;
  let inside = ray4.w > 0.5;
  let mask = u32(u.env2.w + 0.5);
  let th = u.time_seed.x;
  let seed = bitcast<u32>(u.time_seed.y);

  let sunEl = u.env2.y;
  let day = smoothstep(-0.12, 0.10, sunEl);
  let nightFactor = 1.0 - day;
  let moonWash = u.env.y * max(sin(u.env.w), 0.0);

  var col = skyBackground(d);

  if ((mask & 8u) != 0u) {
    col += stars(d, th, nightFactor, moonWash);
  }
  if ((mask & 16u) != 0u) {
    col += moon(d);
  }

  var aur = vec3f(0.0);
  if ((mask & 7u) != 0u) {
    aur = raymarchAurora(d, th, u.time_seed.z, seed, mask);
  }
  col += aur;

  if ((mask & 32u) != 0u) {
    let cl = cloudLayer(d, th);
    let a = cl.w;
    let cloudShade = cl.xyz + aur * 0.22 * a + vec3f(0.03, 0.05, 0.08) * moonWash;
    col = mix(col, cloudShade, a);
  }

  if ((mask & 64u) != 0u) {
    col += cityGlow(d);
  }

  if ((mask & 128u) != 0u) {
    let g = groundLayer(d, th, seed);
    col = mix(col, g.xyz + aur * 0.05 + vec3f(1.0, 0.5, 0.22) * 0.05 * clamp((u.env2.z - 1.0) / 8.0, 0.0, 1.0), g.w);
  }

  if (!inside) {
    col = vec3f(0.003, 0.005, 0.011);
  }

  // 相机曝光 + 饱和度 + ACES + 颗粒 + 暗角 + 抖动 + gamma
  col *= u.post.x;
  let luma = dot(col, vec3f(0.299, 0.587, 0.114));
  col = mix(vec3f(luma), col, 1.12);
  col = aces(col);

  let grainH = hash3i(i32(fp.x * 1.7), i32(fp.y * 1.7), i32(th * 48.0), 4242u);
  col += (grainH - 0.5) * u.post.y * 0.10;

  let vigCoord = (fp.xy - 0.5 * u.res.xy) / u.res.y;
  let vig = smoothstep(1.35, 0.30, length(vigCoord));
  col *= mix(0.80, 1.0, vig);

  let dither = (hash3i(i32(fp.x), i32(fp.y), 0, 909u) - 0.5) / 255.0;
  col += vec3f(dither);

  col = pow(clamp(col, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  return vec4f(col, 1.0);
}
`;
