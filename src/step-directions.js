// Endpoint matching tolerance in model world coordinates (mm). The preview
// polyline is never used to identify or evaluate a measurement curve.
const endpointTolerance = 0.001;

export function matchStepDirections(kernel, edges, curves) {
  const index = new Map();
  for (const edge of edges) {
    if (edge.boundary || !edge.range) continue;
    for (const point of [edge.range.firstPoint, edge.range.lastPoint]) {
      const key = cellKey(edge.kind, cell(point));
      if (!index.has(key)) index.set(key, new Set());
      index.get(key).add(edge);
    }
  }

  const matchCounts = new Map();
  const matchesByCurve = curves.map(curve => {
    const matches = findMatches(index, curve);
    if (curve.required && curve.start && curve.end && matches.length === 0) {
      throw new Error(`STEPの曲線 ${curve.id} の端点をワールド座標で照合できません。`);
    }
    for (const { edge } of matches) matchCounts.set(edge, (matchCounts.get(edge) ?? 0) + 1);
    return { curve, matches };
  });

  const extraRows = [];
  for (const { curve, matches } of matchesByCurve) {
    if (matches.length === 0) {
      if (!curve.required) {
        extraRows.push({ sourceId: curve.id, kind: curve.kind ?? curve.type, reason: curve.reason });
      }
      continue;
    }
    if (matches.length !== 1 || matchCounts.get(matches[0].edge) !== 1) {
      for (const { edge } of matches) edge.reason = '同じ端点を持つ曲線があり、STEPの向きを一意に対応付けできません。';
      continue;
    }
    const [{ edge, direct, reverse }] = matches;
    edge.sourceId = curve.id;
    if (curve.reason) {
      edge.reason = curve.reason;
      continue;
    }
    if (!edge.lengthMm || !edge.points) continue;
    if (curve.parameterTrim && !verifyParameterTrim(kernel, edge, curve.parameterTrim)) {
      edge.reason = 'B-splineのトリム座標とパラメーターが一致せず、方向を確定できません。';
      continue;
    }

    let forward = direct;
    if (curve.kind === 'circle') {
      const traversal = circleTraversal(kernel, edge, curve.circle);
      if (traversal === null || (!(direct && reverse) && direct !== traversal)) {
        edge.reason = '円の中心・軸または弧の向きをSTEPと照合できません。';
        continue;
      }
      forward = traversal;
    } else if (direct && reverse) {
      edge.reason = '端点が一致または近接しており、始点・終点の向きを確定できません。';
      continue;
    }
    const { first, last, firstPoint, lastPoint } = edge.range;
    edge.direction = forward
      ? { start: firstPoint, end: lastPoint, startParameter: first, endParameter: last }
      : { start: lastPoint, end: firstPoint, startParameter: last, endParameter: first };
    edge.reason = '';
  }
  return extraRows;
}

function cell(point) {
  return point.map(value => Math.floor(value / endpointTolerance));
}

function cellKey(kind, [x, y, z]) {
  return `${kind}:${x},${y},${z}`;
}

export function samePoint(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= endpointTolerance;
}

function verifyParameterTrim(kernel, edge, trim) {
  const { first, last } = edge.range;
  const parameterTolerance = 1e-10 * Math.max(1, Math.abs(first), Math.abs(last));
  for (const { position, parameter } of trim) {
    if (parameter < first - parameterTolerance || parameter > last + parameterTolerance) return false;
    const { x, y, z } = kernel.curvePointAtParam(edge.handle, Math.min(last, Math.max(first, parameter)));
    if (!samePoint(position, [x, y, z])) return false;
  }
  return true;
}

function findMatches(index, curve) {
  if (!curve.kind || !curve.start || !curve.end) return [];
  const start = nearbyCells(index, curve.kind, curve.start);
  const end = nearbyCells(index, curve.kind, curve.end);
  // A model can have many edges incident on one vertex. Scan the smaller
  // endpoint neighborhood and still compare both ends within the tolerance.
  const buckets = start.count <= end.count ? start.buckets : end.buckets;
  const matches = new Map();
  for (const bucket of buckets) {
    for (const edge of bucket) {
      const { firstPoint, lastPoint } = edge.range;
      const direct = samePoint(curve.start, firstPoint) && samePoint(curve.end, lastPoint);
      const reverse = samePoint(curve.start, lastPoint) && samePoint(curve.end, firstPoint);
      if (direct || reverse) matches.set(edge, { edge, direct, reverse });
    }
  }
  return [...matches.values()];
}

function nearbyCells(index, kind, point) {
  const [x, y, z] = cell(point);
  const buckets = [];
  let count = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = index.get(cellKey(kind, [x + dx, y + dy, z + dz]));
        if (!bucket) continue;
        buckets.push(bucket);
        count += bucket.size;
      }
    }
  }
  return { buckets, count };
}

function circleTraversal(kernel, edge, circle) {
  if (!circle) return null;
  const data = kernel.curveData(edge.handle);
  if (data.kind !== 'circle') return null;
  const { center, axis, radius } = data;
  if (!samePoint([center.x, center.y, center.z], circle.center)
      || !(Math.abs(radius - circle.radius) <= endpointTolerance)) return null;
  const circumference = 2 * Math.PI * circle.radius;
  if (edge.lengthMm > circumference + endpointTolerance
      || (edge.closed && Math.abs(edge.lengthMm - circumference) > endpointTolerance)) return null;
  const orientation = axis.x * circle.axis[0] + axis.y * circle.axis[1] + axis.z * circle.axis[2];
  if (!(Math.abs(orientation) >= 1 - 1e-8)) return null;
  return (orientation > 0) === circle.forward;
}
