// 空间天气数据处理 Worker：
//  - 生成确定性冬季数据集
//  - 解析用户导入的 JSON/CSV
//  - 计算夜间最佳窗口 / 评分曲线
// 所有 CPU 密集的数据处理都在这里，避免阻塞 UI 与渲染帧。

import { generateSeasonDataset } from '../core/season';
import { parseImport } from '../core/importData';
import { computePlanRange, scoreCurve } from '../core/forecast';
import type { WorkerRequest, WorkerResponse } from '../core/protocol';

// 不依赖 WebWorker lib 配置：用最小结构类型描述 worker 全局
const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
};

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const reply = (res: WorkerResponse): void => ctx.postMessage(res);
  try {
    switch (req.type) {
      case 'generate-season': {
        const dataset = generateSeasonDataset();
        reply({ id: req.id, ok: true, kind: 'season', dataset });
        break;
      }
      case 'parse-import': {
        const result = parseImport(req.text, req.fileName);
        reply({
          id: req.id,
          ok: true,
          kind: 'import',
          dataset: result.dataset,
          kpCount: result.kpCount,
          windCount: result.windCount,
          warnings: result.warnings,
        });
        break;
      }
      case 'compute-windows': {
        const windows = computePlanRange(req.point, req.dateKeys, req.dataset);
        reply({ id: req.id, ok: true, kind: 'windows', windows });
        break;
      }
      case 'compute-curve': {
        const curve = scoreCurve(req.point, req.dateKey, req.dataset).map((s) => ({
          t: s.t,
          score: s.score,
          kp: s.kp,
          cloud: s.cloud,
        }));
        reply({ id: req.id, ok: true, kind: 'curve', curve });
        break;
      }
      default: {
        const exhaustive: never = req;
        reply({ id: (exhaustive as WorkerRequest).id ?? -1, ok: false, error: '未知请求类型' });
      }
    }
  } catch (err) {
    reply({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
