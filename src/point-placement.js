export const defaultPlacement = Object.freeze({ mode: 'count', count: 2, pitchMm: 10, includeStart: true, includeEnd: true });

export function planPlacement(curve, settings) {
  const { lengthMm, closed, lengthToleranceMm } = curve;
  if (!Number.isFinite(lengthMm) || lengthMm <= 0) throw new Error('測定線の長さを確認できません。');
  const { mode } = settings;
  let pointCount;
  let distanceAt;
  if (mode === 'count') {
    const minimum = closed ? 1 : 2;
    const { count } = settings;
    if (!Number.isSafeInteger(count) || count < minimum) throw new Error(`点数は${minimum}以上の整数を指定してください。`);
    pointCount = count;
    const sections = closed ? count : count - 1;
    distanceAt = index => lengthMm * (index / sections);
  } else if (mode === 'pitch') {
    const { pitchMm, includeStart, includeEnd } = settings;
    if (!Number.isFinite(pitchMm) || pitchMm <= 0) throw new Error('ピッチは0より大きい有限の値を指定してください。');
    const endpointTolerance = Math.min(lengthMm / 4, pitchMm / 100, Math.max(lengthToleranceMm ?? 0, 8 * Number.EPSILON * lengthMm));
    let interior = Math.floor(lengthMm / pitchMm);
    if (!Number.isSafeInteger(interior)) throw new Error('このピッチでは測点数を表せません。');
    if (interior > 0 && interior * pitchMm >= lengthMm - endpointTolerance) interior--;
    const atStart = includeStart ? 1 : 0;
    const atEnd = includeEnd && !(closed && includeStart) ? 1 : 0;
    pointCount = atStart + interior + atEnd;
    distanceAt = index => index >= atStart + interior ? lengthMm : (index + 1 - atStart) * pitchMm;
  } else {
    throw new Error('配置方式を選択してください。');
  }
  // Materialized point lists use a JavaScript array. Its representable length
  // also keeps every regular count position distinct at the far endpoint.
  if (pointCount > 0xffffffff) throw new Error('計算結果の点数が一覧で扱える範囲を超えています。');
  return {
    lengthMm,
    pointCount,
    startRemainderMm: pointCount ? distanceAt(0) : 0,
    endRemainderMm: pointCount ? lengthMm - distanceAt(pointCount - 1) : lengthMm,
    pointAt(index) {
      if (!Number.isInteger(index) || index < 0 || index >= pointCount) throw new RangeError('測点番号が配置範囲外です。');
      const distanceMm = distanceAt(index);
      const atClosedSeam = closed && (distanceMm === 0 || distanceMm === lengthMm);
      return {
        distanceMm,
        position: curve.positionAt(atClosedSeam ? 0 : distanceMm),
        atClosedSeam,
      };
    },
  };
}
