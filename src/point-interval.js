import { createPointMatcher, onLineToleranceMm } from './point-validation.js';

export function findPointInterval(kernel, lines, anchors, toleranceMm) {
  const preferred = new Set(anchors.map(anchor => anchor.lineNumber));
  const interval = findAmong(kernel, lines, preferred, anchors, toleranceMm);
  if (interval) return interval;
  if (preferred.size > 1) {
    // At shared vertices the CSV matcher can label the endpoints with different adjacent edges.
    const others = [...lines.keys()].filter(number => !preferred.has(number));
    const common = findAmong(kernel, lines, others, anchors, toleranceMm);
    if (common) return common;
  }
  throw new Error('同じ測定線上の異なる2点を選んでください。');
}

function findAmong(kernel, lines, candidates, anchors, toleranceMm) {
  let interval = null;
  for (const lineNumber of candidates) {
    const line = lines.get(lineNumber);
    if (!line) continue;
    const matcher = createPointMatcher(kernel, [line]);
    const hits = anchors.map(({ position }) => matcher.match(position).inRange);
    if (hits.some(hit => !hit || hit.distanceMm > Math.max(toleranceMm, onLineToleranceMm))) continue;

    const direction = Math.sign(line.direction.endParameter - line.direction.startParameter);
    const [startParameter, endParameter] = hits.map(hit => hit.parameter).sort((a, b) => direction * (a - b));
    if (startParameter === endParameter) continue;
    if (interval) throw new Error('2点を結ぶ測定線を一意に特定できません。');
    function evaluate(parameter) {
      const { x, y, z } = kernel.curvePointAtParam(line.handle, parameter);
      return [x, y, z];
    }
    interval = {
      ...line,
      closed: false,
      direction: { startParameter, endParameter, start: evaluate(startParameter), end: evaluate(endParameter) },
    };
  }
  return interval;
}
