// 首次启动的内置种子数据：观测点与历史观测脚本。
// 历史记录中的时间与 season.ts 的磁暴事件表对齐，形成可讲通的叙事。

import { hashString32 } from './rng';
import { ALL_LAYERS } from './types';
import type { GeoPoint, ObservationRecord, PhotoParams, Itinerary } from './types';

const SEED_BASE = Date.UTC(2026, 10, 1, 0, 0);

export const DEFAULT_POINTS: GeoPoint[] = [
  {
    id: 'p-mohe-beijicun',
    name: '北极村景区',
    lat: 53.482,
    lon: 122.347,
    altitudeM: 486,
    bortle: 2,
    region: '黑龙江 · 漠河',
    note: '中国最北的村落之一，极光热门观测地，周边光污染极低，团队首选营地。',
    builtin: true,
    createdAt: SEED_BASE + 1,
  },
  {
    id: 'p-mohe-beihong',
    name: '北红村',
    lat: 53.552,
    lon: 123.335,
    altitudeM: 520,
    bortle: 2,
    region: '黑龙江 · 漠河',
    note: '真正地理意义上的最北村庄，原始木刻楞民居，光害极小，车程略远。',
    builtin: true,
    createdAt: SEED_BASE + 2,
  },
  {
    id: 'p-mohe-luoguhe',
    name: '洛古河村',
    lat: 53.372,
    lon: 121.668,
    altitudeM: 470,
    bortle: 3,
    region: '黑龙江 · 漠河',
    note: '黑龙江源头附近的安静村落，江面开阔，适合朝北构图。',
    builtin: true,
    createdAt: SEED_BASE + 3,
  },
  {
    id: 'p-mohe-city',
    name: '漠河市区（西林吉）',
    lat: 52.972,
    lon: 122.535,
    altitudeM: 432,
    bortle: 5,
    region: '黑龙江 · 漠河',
    note: '县城驻地，酒店与补给集中，但路灯与招牌光害明显，仅作集合与应急。',
    builtin: true,
    createdAt: SEED_BASE + 4,
  },
  {
    id: 'p-genhe',
    name: '根河郊外',
    lat: 50.783,
    lon: 121.525,
    altitudeM: 720,
    bortle: 3,
    region: '内蒙古 · 呼伦贝尔',
    note: '“中国冷极”，冬季晴天率高、空气通透；磁纬略低，需要更强活动。',
    builtin: true,
    createdAt: SEED_BASE + 5,
  },
  {
    id: 'p-tromso',
    name: '特罗姆瑟郊外',
    lat: 69.649,
    lon: 18.956,
    altitudeM: 24,
    bortle: 3,
    region: '挪威 · 北极圈',
    note: '位于极光椭圆核心（演示磁纬约 67.6°），Kp 3-4 即可见，作为高纬对照点。',
    builtin: true,
    createdAt: SEED_BASE + 6,
  },
];

export interface SeedObservationSpec {
  id: string;
  t: number;
  pointId: string;
  kp: number;
  rating: ObservationRecord['rating'];
  title: string;
  note: string;
  /** 示意照片的云量 0..1 */
  photoCloud: number;
}

export const SEED_OBSERVATIONS: SeedObservationSpec[] = [
  {
    id: 'obs-h1',
    t: Date.UTC(2025, 10, 15, 14, 40), // 北京 11-15 22:40
    pointId: 'p-mohe-beijicun',
    kp: 5.7,
    rating: 'clear',
    title: '初冬首遇完整绿色帘幕',
    note: '22:40 前后正北方向升起一道完整绿色帘幕，底部带紫红边，持续约 40 分钟；天空通透，客人第一次看到极光非常兴奋。',
    photoCloud: 0.08,
  },
  {
    id: 'obs-h2',
    t: Date.UTC(2025, 11, 1, 17, 10), // 北京 12-02 01:10
    pointId: 'p-mohe-beihong',
    kp: 6.3,
    rating: 'strong',
    title: '红色顶 + 绿色帘的大爆发',
    note: '凌晨 1 点活动增强，绿色帘幕从天顶铺到北方，高空出现明显红色光晕，相机长曝拍出肉眼未见的红层。',
    photoCloud: 0.12,
  },
  {
    id: 'obs-h3',
    t: Date.UTC(2026, 0, 18, 15, 5), // 北京 01-18 23:05
    pointId: 'p-genhe',
    kp: 4.2,
    rating: 'faint',
    title: 'Kp 不高但通透，北方地平线微光',
    note: '根河当夜晴空万里，Kp 只有 4.2，肉眼仅见北方地平线淡淡的绿色光带，相机 15s 长曝才清晰。说明几何位置与晴度同样重要。',
    photoCloud: 0.25,
  },
  {
    id: 'obs-h4',
    t: Date.UTC(2026, 1, 20, 16, 30), // 北京 02-21 00:30
    pointId: 'p-mohe-beijicun',
    kp: 7.8,
    rating: 'strong',
    title: '强磁暴夜：天顶帘幕舞动',
    note: 'Kp 7.8 的强磁暴，23:30 到凌晨 2 点帘幕不断折叠舞动，绿色为主、红色上缘明显，全团拍到满意照片。',
    photoCloud: 0.1,
  },
  {
    id: 'obs-h5',
    t: Date.UTC(2026, 2, 8, 13, 50), // 北京 03-08 21:50
    pointId: 'p-mohe-city',
    kp: 6.9,
    rating: 'clear',
    title: '市区边缘的光污染考验',
    note: '在漠河市区边缘拍摄，路灯和招牌让天空发橙，肉眼可见但照片噪点大；开车 20 分钟到郊外后效果完全不同。',
    photoCloud: 0.45,
  },
  {
    id: 'obs-h6',
    t: Date.UTC(2026, 10, 11, 18, 20), // 北京 11-12 02:20，对齐 Storm A 峰值
    pointId: 'p-mohe-beijicun',
    kp: 7.3,
    rating: 'strong',
    title: '本冬季第一场强风暴',
    note: '11 月 12 日凌晨（数据集 Storm A 峰值时段），北极村晴冷，Kp 7.3，帘幕形态复杂，是本季最佳观测夜之一。',
    photoCloud: 0.06,
  },
  {
    id: 'obs-h7',
    t: Date.UTC(2026, 10, 28, 15, 15), // 北京 11-28 23:15
    pointId: 'p-mohe-city',
    kp: 5.1,
    rating: 'none',
    title: '只看 Kp 白跑一趟：云层 90%',
    note: '导游看到 Kp 5 就带团出发，结果当夜阴天，头顶全是云，客人在零下三十度等了两个小时什么都没看到。Kp 只是空间天气的一个数。',
    photoCloud: 0.92,
  },
  {
    id: 'obs-h8',
    t: Date.UTC(2026, 11, 3, 16, 40), // 北京 12-04 00:40，对齐 Storm C
    pointId: 'p-mohe-beijicun',
    kp: 7.7,
    rating: 'none',
    title: 'Kp 7.7 仍扑空：强磁暴遇上云系',
    note: '12 月 3 日 Kp 冲到 7.7，是冬季最强活动之一，但漠河正好被云系覆盖（云量约 88%）。这正是本系统要解决的问题：把 Kp、磁纬椭圆、云、月、光污染放在一起预报。',
    photoCloud: 0.88,
  },
];

/** 由观测脚本构造完整记录（照片参数在此绑定，照片本身由渲染引擎生成） */
export function buildSeedObservation(
  spec: SeedObservationSpec,
  point: GeoPoint,
  moonIllum: number,
  photoDataUrl: string,
): ObservationRecord {
  const params: PhotoParams = {
    seed: hashString32(spec.id) ^ 0xa17a2026,
    t: spec.t,
    lat: point.lat,
    lon: point.lon,
    bortle: point.bortle,
    kp: spec.kp,
    cloud: spec.photoCloud,
    moonIllum,
    mask: ALL_LAYERS,
  };
  return {
    id: spec.id,
    t: spec.t,
    pointId: point.id,
    pointName: point.name,
    kp: spec.kp,
    rating: spec.rating,
    title: spec.title,
    note: spec.note,
    photo: photoDataUrl,
    photoParams: params,
    photoGenerated: true,
    createdAt: SEED_BASE + 100 + SEED_OBSERVATIONS.indexOf(spec),
  };
}

export const SEED_ITINERARY: Itinerary = {
  id: 'it-seed-mohe-5nights',
  name: '漠河追光 5 日团（12/05–12/09）',
  pointId: 'p-mohe-beijicun',
  pointName: '北极村景区',
  startDate: '2026-12-05',
  endDate: '2026-12-09',
  nights: ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'],
  createdAt: SEED_BASE + 200,
};
