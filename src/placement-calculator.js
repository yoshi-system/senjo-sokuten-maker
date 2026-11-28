import { createArcLengthCurve } from './arc-length.js';
import { planPlacement } from './point-placement.js';

export function createPlacementCalculator(kernel) {
  const curves = new WeakMap();
  return async (line, settings, { expectedCount, signal, onProgress } = {}) => {
    signal?.throwIfAborted();
    let curve = curves.get(line);
    if (!curve) {
      curve = createArcLengthCurve(kernel, line);
      curves.set(line, curve);
    }
    const plan = planPlacement(curve, settings);
    if (expectedCount !== undefined && plan.pointCount !== expectedCount) {
      throw new Error('再計算後の点数が保存時と一致しません。');
    }

    const points = [];
    onProgress?.({ done: 0, total: plan.pointCount });
    let sliceStart = performance.now();
    for (let i = 0; i < plan.pointCount; i++) {
      points.push(plan.pointAt(i));
      if (i % 32 === 0 && performance.now() - sliceStart >= 16) {
        onProgress?.({ done: i + 1, total: plan.pointCount });
        await new Promise(resolve => setTimeout(resolve, 0));
        signal?.throwIfAborted();
        sliceStart = performance.now();
      }
    }
    const { lengthMm, startRemainderMm, endRemainderMm } = plan;
    return { lengthMm, startRemainderMm, endRemainderMm, points };
  };
}
