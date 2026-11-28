const hashUpperBound = 0x7fffffff;

export function readModelEdges(kernel, shape, unknownDirection = 'STEPから始点・終点の向きを確定できません。') {
  const handles = kernel.getSubShapes(shape, 'edge');
  const faceCount = kernel.subShapeCount(shape, 'face');
  const faceEdges = readFaceEdges(kernel.edgeToFaceMap(shape, hashUpperBound));
  const samples = readPreviewSamples(kernel.wireframe(shape));
  const edges = handles.map(handle => {
    const hash = kernel.hashCode(handle, hashUpperBound);
    return readEdge(kernel, handle, faceEdges.has(hash), samples.get(hash), unknownDirection);
  });
  return { edges, handles, faceCount };
}

export function assembleCadModel(kernel, shape, { edges, handles, faceCount }, { schema, unit }, rows = edges) {
  let nextNumber = 1;
  for (const row of rows) {
    if (row.direction) row.lineNumber = nextNumber++;
  }

  // A model owns only the root and edge handles obtained during its read.
  let disposed = false;
  return {
    schema,
    unit,
    faceCount,
    edgeCount: edges.length,
    rows,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const handle of handles) kernel.release(handle);
      kernel.release(shape);
    },
  };
}

function readFaceEdges(data) {
  const edges = new Set();
  for (let index = 0; index < data.length;) {
    const hash = data[index++];
    const faces = data[index++];
    if (!Number.isInteger(faces) || faces < 0 || index + faces > data.length) {
      throw new Error('エッジと面の接続情報を確認できません。');
    }
    if (faces > 0) edges.add(hash);
    index += faces;
  }
  return edges;
}

function readPreviewSamples({ points, edgeGroups }) {
  const samples = new Map();
  for (let index = 0; index < edgeGroups.length; index += 3) {
    const [offset, count, hash] = edgeGroups.subarray(index, index + 3);
    // Hashes are only used for the approximate preview and conservative
    // boundary exclusion. A duplicate preview hash is resampled per edge.
    samples.set(hash, samples.has(hash) ? null : points.subarray(offset, offset + count));
  }
  return samples;
}

function readEdge(kernel, handle, boundary, samples, unknownDirection) {
  const points = samples?.length >= 6 && samples.every(Number.isFinite) ? samples : null;
  const edge = { handle, boundary, points, kind: null, direction: null, lengthMm: null };
  edge.reason = boundary ? 'ソリッドまたはサーフェスの境界エッジです。' : unknownDirection;
  try {
    edge.kind = kernel.curveType(handle);
    const { first, last } = kernel.curveParameters(handle);
    if (!Number.isFinite(first) || !Number.isFinite(last) || first >= last) return edge;

    const firstPoint = pointAt(kernel, handle, first);
    const lastPoint = pointAt(kernel, handle, last);
    if (!firstPoint || !lastPoint) return edge;
    edge.range = { first, last, firstPoint, lastPoint };
    edge.closed = kernel.curveIsClosed(handle);
    const length = kernel.curveLength(handle);
    if (Number.isFinite(length) && length > 0) edge.lengthMm = length;
    if (!validSamples(points, firstPoint, lastPoint)) {
      edge.points = null;
      edge.points = sampleCurve(kernel, handle, first, last, edge.kind === 'line' ? 1 : 48);
    }
  } catch {
    edge.lengthMm = null;
    if (!boundary) edge.reason = 'このエッジの曲線形状を取得できません。';
    return edge;
  }
  if (!boundary && !edge.lengthMm) edge.reason = 'このエッジの有効な長さを確認できません。';
  else if (!boundary && !edge.points) edge.reason = 'このエッジを3Dプレビューに表示できません。';
  return edge;
}

function pointAt(kernel, handle, parameter) {
  const { x, y, z } = kernel.curvePointAtParam(handle, parameter);
  return [x, y, z].every(Number.isFinite) ? [x, y, z] : null;
}

function validSamples(samples, first, last) {
  if (!samples || samples.length < 6) return false;
  const head = samples.subarray(0, 3);
  const tail = samples.subarray(samples.length - 3);
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 0.001;
  return (near(head, first) && near(tail, last)) || (near(head, last) && near(tail, first));
}

function sampleCurve(kernel, handle, first, last, segments) {
  const points = new Float64Array((segments + 1) * 3);
  for (let index = 0; index <= segments; index++) {
    const parameter = index === segments ? last : first + (last - first) * index / segments;
    const point = pointAt(kernel, handle, parameter);
    if (!point) return null;
    points.set(point, index * 3);
  }
  return points;
}
