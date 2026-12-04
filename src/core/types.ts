// 全局领域类型定义

/** 观测点 */
export interface GeoPoint {
  id: string;
  name: string;
  /** 纬度，十进制度，WGS84 */
  lat: number;
  /** 经度，十进制度，WGS84 */
  lon: number;
  /** 海拔（米） */
  altitudeM: number;
  /** 光污染等级 Bortle 1（极暗）~ 9（城市中心） */
  bortle: number;
  region: string;
  note?: string;
  /** 内置种子点（不可删除，可编辑覆盖） */
  builtin?: boolean;
  createdAt: number;
}

/** Kp 指数记录（Kp 为 3 小时制，值为 0..9，步长 1/3） */
export interface KpRecord {
  /** 纪元毫秒（UTC） */
  t: number;
  kp: number;
}

/** 太阳风 / 行星际磁场小时记录 */
export interface WindRecord {
  t: number;
  /** 太阳风速度 km/s */
  speed: number;
  /** 质子数密度 cm^-3 */
  density: number;
  /** IMF Bz（nT，南向为负，利于极光） */
  bz: number;
  /** IMF 总场强 Bt（nT） */
  bt: number;
  /** 质子温度 K */
  temp: number;
}

/** 磁暴事件（数据集里的明显活动过程） */
export interface StormEvent {
  id: string;
  start: number;
  peak: number;
  end: number;
  peakKp: number;
  note: string;
}

/** 一个冬季的空间天气数据集 */
export interface SeasonDataset {
  id: string;
  /** 季节标签，如 2026-2027 */
  season: string;
  start: number;
  end: number;
  kp: KpRecord[];
  wind: WindRecord[];
  storms: StormEvent[];
  /** synthetic = 程序生成的测试冬季；imported = 用户导入 */
  source: 'synthetic' | 'imported';
  createdAt: number;
}

/** 评分分项（0..100） */
export interface ScoreComponents {
  /** 磁纬度几何 / 椭圆位置 */
  geo: number;
  /** Kp + 太阳风速度 */
  kp: number;
  /** Bz 南向 */
  bz: number;
  /** 云量 */
  cloud: number;
  /** 月光 */
  moon: number;
  /** 光污染 */
  light: number;
  /** 黑夜程度（太阳高度） */
  darkness: number;
}

/** 某观测点某一夜的最佳窗口预报 */
export interface NightWindow {
  /** 当地日期键 YYYY-MM-DD（夜晚所属的傍晚日期，UTC+8） */
  dateKey: string;
  /** 夜扫掠区间 [当地 15:00, 次日 09:00]，epoch ms */
  nightStart: number;
  nightEnd: number;
  /** 最佳时段 */
  bestStart: number;
  bestEnd: number;
  /** 峰值时刻 */
  peakAt: number;
  /** 综合评分 0..100 */
  score: number;
  /** 最佳方位角（正北顺时针，度） */
  azDeg: number;
  /** 最佳仰角（度，主帘幕峰值） */
  elDeg: number;
  /** 方位中文描述 */
  azLabel: string;
  /** 窗口内峰值 Kp（插值） */
  peakKp: number;
  /** 窗口平均云量 % */
  avgCloud: number;
  /** 月相照明 0..1 */
  moonIllum: number;
  /** 月亮在窗口内是否在地平线上 */
  moonUp: boolean;
  components: ScoreComponents;
  /** 一句话建议 */
  summary: string;
}

/** 历史观测记录 */
export interface ObservationRecord {
  id: string;
  /** 观测时刻 epoch ms */
  t: number;
  pointId: string;
  pointName: string;
  kp: number;
  /** 观测结果分级 */
  rating: 'strong' | 'clear' | 'faint' | 'none';
  title: string;
  note: string;
  /** 照片 dataURL（JPEG），用户上传或引擎生成 */
  photo?: string;
  /** 照片对应的渲染参数（程序生成照片时可复现） */
  photoParams?: PhotoParams;
  /** 照片是否为引擎生成的示意照 */
  photoGenerated?: boolean;
  createdAt: number;
}

/** 照片 / 预演快照的可复现渲染参数 */
export interface PhotoParams {
  seed: number;
  t: number;
  lat: number;
  lon: number;
  bortle: number;
  kp: number;
  cloud: number;
  moonIllum: number;
  /** 图层位掩码 */
  mask: number;
}

/** 行程单 */
export interface Itinerary {
  id: string;
  name: string;
  pointId: string;
  pointName: string;
  startDate: string;
  endDate: string;
  /** 包含的日期键 */
  nights: string[];
  createdAt: number;
}

/** 天空渲染参数（WebGPU / Canvas2D 共用，纯数据、可序列化） */
export interface SkyParams {
  /** 场种子（由观测点 id 哈希 + 全局盐得到） */
  seed: number;
  /** 仿真时刻 epoch ms —— 形态只由它和地点/参数决定 */
  t: number;
  kp: number;
  /** 云量 0..1 */
  cloud: number;
  /** 月相照明 0..1 */
  moonIllum: number;
  /** Bortle 1..9 */
  bortle: number;
  /** 图层位掩码 */
  mask: number;
  /** 相机曝光增益（由相机参数算出） */
  exposureGain: number;
  /** 胶片/高感颗粒强度 0..1 */
  grain: number;
  /** 投影：fisheye 全天空鱼眼 / perspective 透视 */
  projection: 'fisheye' | 'perspective';
  /** 透视相机方位角（弧度，正北 0 顺时针） */
  camAz: number;
  /** 透视相机仰角（弧度） */
  camEl: number;
  /** 透视垂直视场角（弧度） */
  camFov: number;
  /** 质量档位 */
  quality: 'auto' | 'low' | 'medium' | 'high';
}

/** 图层位掩码 */
export const LAYER = {
  GREEN: 1 << 0,
  RED: 1 << 1,
  BLUE: 1 << 2,
  STARS: 1 << 3,
  MOON: 1 << 4,
  CLOUDS: 1 << 5,
  CITY: 1 << 6,
  GROUND: 1 << 7,
} as const;

export const ALL_LAYERS =
  LAYER.GREEN | LAYER.RED | LAYER.BLUE | LAYER.STARS | LAYER.MOON | LAYER.CLOUDS | LAYER.CITY | LAYER.GROUND;
