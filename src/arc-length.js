const splineLengthToleranceMm = 1e-7;
const maxResolutionMm = 0.0001;

export function createArcLengthCurve(kernel, line) {
  const { direction, kind, handle } = line;
  if (!direction || !['line', 'circle', 'bspline'].includes(kind)) {
    throw new Error('始点と終点を確定した測定線を選択してください。');
  }
  const { start, end, startParameter, endParameter } = direction;
  const parameterSpan = endParameter - startParameter;
  if (!Number.isFinite(parameterSpan) || parameterSpan === 0) throw new Error('曲線の有効な範囲を確認できません。');
  const low = Math.min(startParameter, endParameter);
  const high = Math.max(startParameter, endParameter);
  const delta = end.map((value, axis) => value - start[axis]);
  const chord = Math.hypot(...delta);

  let lengthMm;
  let byDistance;
  if (kind === 'line') {
    lengthMm = chord;
    byDistance = distance => start.map((value, axis) => value + delta[axis] * (distance / lengthMm));
  } else {
    const geometry = kernel.curveData(handle);
    const atParameter = parameter => {
      const { x, y, z } = kernel.curvePointAtParam(handle, parameter);
      return [x, y, z];
    };
    if (kind === 'circle') {
      // A STEP full circle may round the seam parameter by a few digits.
      // Use its exact circumference so a dividing pitch hits the seam once.
      lengthMm = geometry.radius * (line.closed ? 2 * Math.PI : Math.abs(parameterSpan));
      byDistance = distance => atParameter(Math.max(low, Math.min(high, startParameter + parameterSpan * (distance / lengthMm))));
    } else {
      const spline = geometry.bspline ?? kernel.getNurbsCurveData(handle);
      const arc = createSplineArc(spline, low, high);
      lengthMm = arc.lengthMm;
      byDistance = distance => atParameter(arc.parameterAt(parameterSpan > 0 ? distance : lengthMm - distance));
    }
  }
  if (!Number.isFinite(lengthMm) || lengthMm <= 0) throw new Error('曲線の有効な長さを確認できません。');
  const scale = Math.max(lengthMm, ...start.map(Math.abs), ...end.map(Math.abs));
  const resolution = 16 * Number.EPSILON * scale;
  if (resolution > maxResolutionMm) {
    throw new Error('座標の数値分解能が点配置の精度目標を満たしません。');
  }
  if (lengthMm < chord - Math.max(resolution, splineLengthToleranceMm)) {
    throw new Error('曲線の弧長が始点と終点を結ぶ距離より短く、点配置を確定できません。');
  }
  return {
    lengthMm,
    closed: Boolean(line.closed),
    lengthToleranceMm: kind === 'bspline' ? splineLengthToleranceMm : 0,
    positionAt(distance) {
      if (!Number.isFinite(distance) || distance < 0 || distance > lengthMm) {
        throw new RangeError('測点の距離が曲線の範囲外です。');
      }
      if (distance === 0) return [...start];
      if (distance === lengthMm) return [...end];
      const point = byDistance(distance);
      if (!point.every(Number.isFinite)) throw new Error('測点の座標を評価できません。');
      return point;
    },
  };
}

function createSplineArc(data, low, high) {
  const { speed, breaks } = splineSpeed(data, low, high);
  const leaves = [];
  const tolerance = splineLengthToleranceMm / (breaks.length - 1);
  let total = 0;
  for (let i = 1; i < breaks.length; i++) {
    subdivide(breaks[i - 1], breaks[i], gauss5(speed, breaks[i - 1], breaks[i]), tolerance, 0);
  }

  function subdivide(a, b, estimate, errorBudget, depth) {
    const middle = a + (b - a) / 2;
    const left = gauss5(speed, a, middle);
    const right = gauss5(speed, middle, b);
    const refined = left + right;
    if (Math.abs(refined - estimate) <= Math.max(errorBudget, refined * Number.EPSILON * 16)) {
      if (refined > 0) {
        leaves.push({ a, b, startLength: total, length: refined });
        total += refined;
      }
      return;
    }
    if (depth >= 28 || middle === a || middle === b) throw new Error('B-splineの弧長を必要な精度で計算できません。');
    subdivide(a, middle, left, errorBudget / 2, depth + 1);
    subdivide(middle, b, right, errorBudget / 2, depth + 1);
  }

  function parameterAt(distance) {
    if (distance <= 0) return low;
    if (distance >= total) return high;
    let first = 0;
    let last = leaves.length - 1;
    while (first < last) {
      const middle = Math.floor((first + last) / 2);
      const leaf = leaves[middle];
      if (distance > leaf.startLength + leaf.length) first = middle + 1;
      else last = middle;
    }
    const { a, b, startLength, length } = leaves[first];
    const target = distance - startLength;
    if (target <= 0) return a;
    if (target >= length) return b;

    let lower = a;
    let upper = b;
    let parameter = a + (b - a) * (target / length);
    for (let iteration = 0; iteration < 52; iteration++) {
      const middle = a + (parameter - a) / 2;
      const residual = gauss5(speed, a, middle) + gauss5(speed, middle, parameter) - target;
      if (Math.abs(residual) <= splineLengthToleranceMm) return parameter;
      if (residual < 0) lower = parameter;
      else upper = parameter;
      const candidate = parameter - residual / speed(parameter);
      const next = candidate > lower && candidate < upper ? candidate : lower + (upper - lower) / 2;
      if (next === parameter) break;
      parameter = next;
    }
    throw new Error('B-spline上の測点位置を必要な精度で計算できません。');
  }

  return { lengthMm: total, parameterAt };
}

// Gauss–Legendre nodes lie inside each interval. Splitting at every knot
// keeps a derivative discontinuity from crossing an integration interval.
function gauss5(speed, a, b) {
  const half = (b - a) / 2;
  if (half === 0) return 0;
  const center = a + half;
  const p = half * 0.5384693101056831;
  const q = half * 0.906179845938664;
  const value = half * (0.5688888888888889 * speed(center)
    + 0.4786286704993665 * (speed(center - p) + speed(center + p))
    + 0.2369268850561891 * (speed(center - q) + speed(center + q)));
  if (!Number.isFinite(value)) throw new Error('B-splineの弧長を評価できません。');
  return value;
}

function splineSpeed(data, low, high) {
  const { degree, knots, multiplicities, poles, weights, periodic } = data;
  const count = poles.length / 3;
  if (periodic) throw new Error('周期B-splineの弧長を確定できません。');
  if (!Number.isInteger(degree) || degree < 1 || degree >= count || !Number.isInteger(count)
      || knots.length < 2 || knots.length !== multiplicities.length || !poles.every(Number.isFinite)
      || (weights.length && (weights.length !== count || !weights.every(weight => Number.isFinite(weight) && weight > 0)))) {
    throw new Error('B-splineの制御点、次数、ノット、重みを確認できません。');
  }
  const expanded = [];
  for (let i = 0; i < knots.length; i++) {
    const knot = knots[i];
    const repeat = multiplicities[i];
    const maxRepeat = (i === 0 || i === knots.length - 1) ? degree + 1 : degree;
    if (!Number.isFinite(knot) || (i > 0 && knot <= knots[i - 1])
        || !Number.isInteger(repeat) || repeat < 1 || repeat > maxRepeat) {
      throw new Error('B-splineのノット列を確認できません。');
    }
    for (let j = 0; j < repeat; j++) expanded.push(knot);
  }
  if (expanded.length !== count + degree + 1 || low < expanded[degree] || high > expanded[count]) {
    throw new Error('B-splineのトリム範囲を確認できません。');
  }

  let maxWeight = weights.length ? 0 : 1;
  for (const weight of weights) maxWeight = Math.max(maxWeight, weight);
  const control = new Float64Array(count * 4);
  const derivative = new Float64Array((count - 1) * 4);
  for (let i = 0; i < count; i++) {
    const weight = weights.length ? weights[i] / maxWeight : 1;
    for (let axis = 0; axis < 3; axis++) control[i * 4 + axis] = (poles[i * 3 + axis] - poles[axis]) * weight;
    control[i * 4 + 3] = weight;
  }
  for (let i = 0; i < count - 1; i++) {
    const factor = degree / (expanded[i + degree + 1] - expanded[i + 1]);
    for (let axis = 0; axis < 4; axis++) derivative[i * 4 + axis] = (control[(i + 1) * 4 + axis] - control[i * 4 + axis]) * factor;
  }

  const positionAt = deBoorEvaluator(control, expanded, degree);
  const derivativeAt = deBoorEvaluator(derivative, expanded.slice(1, -1), degree - 1);
  function speed(u) {
    const h = positionAt(u);
    const d = derivativeAt(u);
    const w = h[3];
    return Math.hypot(d[0] - h[0] / w * d[3], d[1] - h[1] / w * d[3], d[2] - h[2] / w * d[3]) / w;
  }
  return { speed, breaks: [low, ...knots.filter(knot => knot > low && knot < high), high] };
}

function deBoorEvaluator(control, knots, degree) {
  const count = control.length / 4;
  const work = new Float64Array((degree + 1) * 4);
  const result = work.subarray(degree * 4);
  return u => {
    let low = degree;
    let high = count;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (u < knots[middle]) high = middle;
      else low = middle;
    }
    const span = low;
    const offset = (span - degree) * 4;
    work.set(control.subarray(offset, offset + work.length));
    for (let level = 1; level <= degree; level++) {
      for (let j = degree; j >= level; j--) {
        const i = span - degree + j;
        const denominator = knots[i + degree + 1 - level] - knots[i];
        const alpha = denominator === 0 ? 0 : (u - knots[i]) / denominator;
        for (let k = j * 4; k < j * 4 + 4; k++) work[k] = work[k - 4] * (1 - alpha) + work[k] * alpha;
      }
    }
    return result;
  };
}
