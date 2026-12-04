# 极光天穹 · Aurora Sky Lab

> 漠河带团追光的浏览器端「极光观测预报 + 全天空天空预演」系统。
> TypeScript 原生应用（无框架）、**自研 WebGPU/WGSL 极光帘幕体渲染**、
> 数据处理在 **Web Worker**、预报与记录持久化在 **IndexedDB**。
> 为解决「导游只看 Kp，客人远道而来却一晚上什么都没看到」的真实痛点：
> 把 Kp、磁纬椭圆位置、Bz/太阳风、云量、月光、光污染、黑夜程度放在同一套预报与预演里。

## 五个业务页面 + 总览

| 路由 | 页面 | 能力 |
| --- | --- | --- |
| `#/` | 总览 | 场景当前要素卡、今夜最佳窗口与评分环、未来 7 夜热力、冬季磁暴时间线、「只看 Kp 为何扑空」权重说明、Canvas2D 实时迷你天空 |
| `#/points` | 观测点 | 录入/编辑/删除观测点（经纬度、海拔、Bortle 光污染 1–9 级）；东北区域地磁地图叠加 Kp 驱动的极光椭圆绿/红带，点击 marker 选中 |
| `#/weather` | 空间天气 | 一个冬季（2026-11-01 ~ 2027-03-31）确定性数据：1208 个 3h Kp、3624 条小时太阳风/IMF、9 个标定磁暴；Kp 柱状趋势、速度/密度双轴折线、Bz 曲线、统计与事件表；**导入 JSON/CSV**（Worker 解析，支持多种字段名与时间格式）、模板下载、恢复内置数据 |
| `#/sky` | 天空预演（核心） | WebGPU 全天空鱼眼 / 透视双投影；极光帘幕体积 raymarch（绿 557.7nm / 红 630nm / 蓝紫分层、丝状射线与褶皱随仿真时间舞动）；叠加星空银河、月亮、程序化云层（遮挡+映光）、城市光辉光、树线雪地；时间播放（4 档速度）/拖动、Kp/云量/光污染「跟随数据 or 手动」、8 个图层开关、手机/单反相机参数与曝光增益+颗粒模拟、自动/低/中/高画质自适应、FPS 与 5 秒性能采样、**形态指纹 + 帧哈希复现验证**、拍照存入历史 |
| `#/plan` | 行程规划 | 选点 + 日期区间（≤14 夜），Worker 每 20 分钟扫描整夜、七维加权评分，给出每晚最佳时段、峰值时刻、方位/仰角、分项与建议；夜评分热力条、最佳夜评分曲线、行程单保存（IndexedDB）/载入/导出文本 |
| `#/history` | 历史记录 | 8 条内置跨冬季观测（含 H7/H8「Kp 高却被云系扑空」教训，示意照片由天空引擎按参数确定性生成，阴天记录为厚云场景）；筛选/搜索、详情、A/B 照片滑杆对比 + 元数据差异、上传真实照片（自动压缩入库）、从预演页一键存快照、按记录时刻跳转预演复现 |

## 快速开始

```bash
npm install        # 依赖仅 devDependencies：vite / typescript / @webgpu/types / tsx / puppeteer-core
npm run dev        # http://127.0.0.1:5173
npm run build      # tsc --noEmit && vite build（产物在 dist/，base './' 可任意静态托管）
npm run preview    # 预览构建产物 http://127.0.0.1:4173
npm run verify     # 核心逻辑校验（tsx 运行 scripts/verify-determinism.ts）
npm run smoke      # 无头 Chrome 冒烟：12 项检查 + WebGPU 帧率/帧哈希 + 全页面截图（需本机 Chrome/Edge）
```

> WebGPU 需要 Chromium 系浏览器（Chrome/Edge 113+，建议开启硬件加速）。
> 不支持 WebGPU 时天空页自动降级为 **Canvas2D 丝带+射线渲染器**（同一确定性场模型），功能不缺失。
> `npm run smoke` 默认访问 `http://127.0.0.1:4174`，可用 `SMOKE_URL` 覆盖；
> 截图与 `smoke-report.json` 输出到 `shots/`。

## 架构与代码地图

```
src/
  core/                # 纯函数领域层（可在 Worker / Node / 浏览器共用，无 DOM 依赖）
    types.ts           # 领域类型 + 图层位掩码
    rng.ts             # FNV 哈希、mulberry32、确定性工具、罗盘方位
    noise.ts           # 三维值噪声 + fBm（与 WGSL hash3i 逐运算对应）
    geo.ts             # 标定偶极地磁坐标（正交基，往返精确）、Kp→椭圆模型、ENU/方位
    time.ts            # 冬季时间轴、北京日期键、确定性月相/月亮位置、太阳高度/黑夜
    season.ts          # 冬季数据集确定性生成器 + 本地云量/天气模型 + 插值
    importData.ts      # JSON/CSV 导入解析（Worker 调用）+ 模板
    forecast.ts        # 20 分钟网格整夜扫描 + 七维评分 + 最佳 3.5h 滑动窗口
    auroraField.ts     # 极光场 CPU 参考实现 + 形态指纹（WGSL 的镜像）
    camera.ts          # 手机/单反预设、EV100、曝光增益、颗粒
    db.ts              # IndexedDB 封装（points/weather/forecasts/itineraries/observations/meta）
    seed.ts            # 6 个内置观测点 + 8 条历史观测脚本 + 种子行程单
  worker/weather.worker.ts   # 生成数据 / 解析导入 / 计算窗口与曲线
  app/
    workerClient.ts    # Worker Promise 客户端（失败时主线程同函数降级）
    dataService.ts     # 数据服务：IDB + Worker + 种子引导 + 预报缓存
    skyInput.ts        # 控件状态 → RenderInput 的唯一转换点
    store.ts           # 跨页 UI 状态（选中点、仿真时刻）
  render/
    wgsl.ts            # 自研 WGSL：鱼眼/透视光线、hash 噪声、极光体积步进、
                       #   星/月/云/城市光/地面合成、ACES、曝光颗粒、暗角、抖动、gamma
    webgpuRenderer.ts  # WebGPU 设备/管线/uniform/自适应画质/FPS/基准/帧哈希
    canvas2d.ts        # Canvas2D 场景绘制（降级渲染 + 历史照片引擎）
    canvas2dRenderer.ts
    photoGen.ts        # 种子历史照片生成（高云量自动切换阴天）
    hash.ts
  ui/
    dom.ts             # hyperscript、SVG 辅助、下载
    router.ts          # 哈希路由 + 清理函数
    overlay.ts         # Toast / Modal / confirm
    kit.ts             # chip / Bortle 点阵 / 评级
    charts.ts          # 零依赖 SVG 图表（Kp 柱、双轴折线、评分环、悬浮提示）
  pages/               # overview / points / weather / sky / plan / history
  main.ts              # 外壳、启动引导、路由注册、自动化钩子 window.__auroraLab
scripts/               # verify-determinism / smoke-browser / 若干诊断与截图脚本
```

## 可复现性（最关键需求）

系统把「同一时刻同一地点帘幕形态可复现」作为一等设计目标，并有三层实测验证：

1. **场是纯函数**：极光形态只由 `(观测点 id 派生种子, 仿真时刻, Kp, 磁坐标, 图层掩码)` 决定；
   渲染路径上没有 `Math.random` / `Date.now()` / 帧号。时间轴是固定的冬季时钟，
   播放/拖动只改变仿真时刻。
2. **CPU 与 GPU 同构**：`auroraField.ts` 的整数哈希、值噪声、fBm、椭圆锚点波浪、
   高斯纬度/高度剖面、丝状调制与 `wgsl.ts` 逐公式对应；页面右下角给出
   `AF-xxxxxxxx` 形态指纹（磁纬剖面量化 + 标量 FNV）。
3. **自动化实测**（`npm run smoke`，本机 Chrome + NVIDIA RTX 3060 无头）：
   - 同参数连续 3 次 `canvas.toDataURL` 的 FNV 帧哈希完全一致；
   - 时间挪走再挪回，帧哈希回到同一帧；
   - 跨构建、跨浏览器进程的同一默认帧哈希一致（如调参前 `838fe4c3`、
     地磁基矢修正后 `22333034`，各自运行内三次一致）；
   - `npm run verify` 校验：两次生成的 1208+3624 条数据逐字节一致、
     漠河/特罗姆瑟/北京磁纬标定、Kp6→北地平线 / Kp8→压顶、
     指纹同参一致/异时异地不同、H8「Kp7.7+云97%」评分显著低于晴夜等。

## 性能目标

- WebGPU 单 pass 全屏三角形 + 光线步进；高画质 64 步、100% 缩放；
  自动画质根据 EMA 帧率在 0.5–1.0 缩放与 32–64 步之间自适应，目标中端显卡 ≥30 FPS。
- 实测（RTX 3060、无头 Chrome、765×765 后备缓冲、高画质 64 步）：
  5 秒基准 **平均 60.3 FPS、1% 低帧 60.6、最大帧时 16.9 ms**（受 60Hz vsync 限制）；
  冒烟过程实时 FPS 读数 47–60。Canvas2D 降级路径同场景 60 FPS。
- 数据处理全部在 Worker；图表为轻量 SVG；主包 gzip ≈ 56 KB（无运行时框架/图表库）。

## 数据与模型说明（演示标定，非实时预报）

- 测试冬季为**固定种子程序化生成**，事件表与历史记录叙事对齐
  （如 2026-12-03 Kp 7.7 强磁暴撞上漠河云系 = 历史 H8 扑空案例；
  2026-12-05 晚场景当前窗口 Kp≈6.3、Bz 南向、高压晴窗，综合评分 92，最佳 02:40–06:20）。
- 地磁采用**标定简化偶极模型**：偶极磁极 `(83.75°N, -82.25°E)`，
  使漠河磁纬 ≈47.7°、特罗姆瑟 ≈67.6°、北京 ≈34.0°，
  与「漠河需 Kp≈7 绿色椭圆南缘才压顶、Kp 5–6 仅北方天空可见」的经验叙事一致；
  正交基保证地理↔磁坐标往返误差为 0。
- Kp→椭圆为经验曲线：绿色赤道缘 `λeq = 66 − 1.7·Kp − 0.1·Kp²`，
  红色 630nm 高层弧向赤道侧延伸约 3–5°。
- 评分权重：几何 24%、云量 24%、活动(Kp+速度) 18%、Bz 12%、月光 10%、光污染 8%、黑夜 4%
  —— 云量与几何权重最高，直接回应「只看 Kp」的误区。
- 月相/月亮位置、太阳高度为确定性天文近似；本地云量由观测点种子 + 大尺度噪声 +
  标定云系/晴窗共同决定。所有数据均为合成测试数据，不代表真实空间天气。

## 验证产物

- `shots/`：冒烟自动截图（`01-overview` … `07-history`、`sky-*` 预演特写、
  `smoke-report.json`）。
- `scripts/verify-determinism.ts`：`npm run verify` 全绿。
- `scripts/smoke-browser.ts`：`npm run smoke` 12/12 通过（数据初始化、六页渲染、
  1208 柱图表、WebGPU 启动、FPS、帧哈希复现、4 秒基准、7 夜卡、8 记录+对比图、
  图层开关、零页面/WGSL 异常）。

## 后续可扩展

接入真实 NOAA SWPC / 中国气象局空间天气数据（导入通道已就绪）、
IndexedDB 多季节数据、WebGPU 3D 噪声纹理进一步降本、
透视视角下的相机轨迹与团组多点位对比、PWA 离线与安装。
