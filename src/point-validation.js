import { formatCoordinate } from './format-coordinate.js';

export const onLineToleranceMm = 1e-9;
const turn = 2 * Math.PI;

export function createPointMatcher(kernel, rows) {
  const projectors = rows.filter(row => row.direction).map(row => ({
    ...makeProjector(kernel, row),
    csvEndpoints: [row.range.firstPoint, row.range.lastPoint].map(point => point.map(value => Number(formatCoordinate(value)))),
  }));
  return {
    match(position) {
      let closest = null;
      let inRange = null;
      let failed = false;
      for (const { row, project, lowerBound, csvEndpoints } of projectors) {
        if (inRange && lowerBound && lowerBound(position) > inRange.distanceMm + onLineToleranceMm) continue;
        try {
          const hit = project(position);
          if (!Number.isFinite(hit.distanceMm)) throw new Error('距離を計算できません。');
          // Six-decimal export can place a true endpoint just past the trim.
          // Compare its real distance against the tolerance, as for any point.
          if (hit.outside && csvEndpoints.some(endpoint => endpoint.every((value, axis) => value === position[axis]))) {
            hit.outside = false;
          }
          const candidate = { row, ...hit };
          if (!closest || hit.distanceMm < closest.distanceMm) closest = candidate;
          if (!hit.outside && (!inRange || hit.distanceMm < inRange.distanceMm)) inRange = candidate;
        } catch {
          failed = true;
        }
      }
      return { closest, inRange, failed, hasLines: projectors.length > 0 };
    },
  };
}

export function validatePoint(point, match, toleranceMm) {
  if (!Number.isFinite(toleranceMm) || toleranceMm < 0) throw new Error('許容値は0以上の有限の数値を指定してください。');
  if (point.reason) return { valid: false, reason: `不正行。${point.reason}`, hit: null };
  if (!match.hasLines) return { valid: false, reason: '測定対象の線がありません。', hit: null };
  if (match.failed || !match.closest) return { valid: false, reason: '線までの距離を確定できません。', hit: null };
  if (match.inRange && match.inRange.distanceMm <= toleranceMm) {
    const reason = match.inRange.distanceMm <= onLineToleranceMm ? '線上' : '許容値内';
    return { valid: true, reason, hit: match.inRange };
  }
  const reason = match.closest.outside ? '線端の範囲外' : '許容値超過';
  return { valid: false, reason, hit: match.closest };
}

function makeProjector(kernel, row) {
  const { first, last, firstPoint, lastPoint } = row.range;
  if (row.kind === 'line') {
    const direction = difference(lastPoint, firstPoint);
    const length = Math.hypot(...direction);
    const unit = direction.map(value => value / length);
    return { row, project(point) {
      const along = dot(difference(point, firstPoint), unit);
      const distance = Math.max(0, Math.min(length, along));
      const hit = firstPoint.map((value, i) => value + distance * unit[i]);
      return {
        distanceMm: distanceBetween(point, hit),
        parameter: first + (last - first) * (distance / length),
        outside: along < -onLineToleranceMm || along > length + onLineToleranceMm,
      };
    } };
  }
  if (row.kind === 'circle') {
    const geometry = kernel.curveData(row.handle);
    const center = xyz(geometry.center);
    const xAxis = xyz(geometry.xDirection);
    const yAxis = cross(xyz(geometry.axis), xAxis);
    const { radius } = geometry;
    const parameterEpsilon = 16 * Number.EPSILON * Math.max(1, Math.abs(first), Math.abs(last));
    return { row, project(point) {
      const offset = difference(point, center);
      const x = dot(offset, xAxis);
      const y = dot(offset, yAxis);
      const distanceFirst = distanceBetween(point, firstPoint);
      const distanceLast = distanceBetween(point, lastPoint);
      const endpoint = { distanceMm: Math.min(distanceFirst, distanceLast), parameter: distanceFirst <= distanceLast ? first : last };
      if (x === 0 && y === 0) return { ...endpoint, outside: false };
      let parameter = Math.atan2(y, x);
      parameter += turn * Math.ceil((first - parameter - parameterEpsilon) / turn);
      if (parameter > last + parameterEpsilon && !row.closed) return { ...endpoint, outside: true };
      parameter = Math.max(first, Math.min(last, parameter));
      const u = radius * Math.cos(parameter);
      const v = radius * Math.sin(parameter);
      const hit = center.map((value, i) => value + u * xAxis[i] + v * yAxis[i]);
      const distanceMm = distanceBetween(point, hit);
      return { ...(distanceMm <= endpoint.distanceMm ? { distanceMm, parameter } : endpoint), outside: false };
    } };
  }

  const firstTangent = endpointTangent(kernel, row.handle, first);
  const lastTangent = endpointTangent(kernel, row.handle, last);
  return {
    row,
    lowerBound: splineBox(kernel, row.handle),
    project(point) {
      const distanceFirst = distanceBetween(point, firstPoint);
      const distanceLast = distanceBetween(point, lastPoint);
      const atFirst = distanceFirst <= distanceLast;
      const endpoint = atFirst ? firstPoint : lastPoint;
      const tangent = atFirst ? firstTangent : lastTangent;
      const endpointDistance = atFirst ? distanceFirst : distanceLast;
      let hit;
      try {
        hit = kernel.projectPointOnEdge(row.handle, { x: point[0], y: point[1], z: point[2] });
      } catch (error) {
        if (!/no projection found/i.test(error?.message ?? '')) throw error;
      }
      if (hit && hit.parameter > first && hit.parameter < last) {
        const distanceMm = distanceBetween(point, xyz(hit.point));
        if (distanceMm <= endpointDistance) return { distanceMm, parameter: hit.parameter, outside: false };
      }
      if (!tangent && !row.closed && endpointDistance > onLineToleranceMm) throw new Error('線端の向きを確定できません。');
      const along = tangent ? dot(difference(point, endpoint), tangent) : 0;
      return {
        distanceMm: endpointDistance,
        parameter: atFirst ? first : last,
        outside: !row.closed && (atFirst ? along < -onLineToleranceMm : along > onLineToleranceMm),
      };
    },
  };
}

function endpointTangent(kernel, handle, parameter) {
  try {
    const tangent = xyz(kernel.curveTangent(handle, parameter));
    const length = Math.hypot(...tangent);
    return length > 0 && Number.isFinite(length) ? tangent.map(value => value / length) : null;
  } catch {
    return null;
  }
}

function splineBox(kernel, handle) {
  try {
    // The loose box is a conservative control-hull bound, independent of
    // preview tessellation. It can only discard a line that's already farther.
    const { xmin, ymin, zmin, xmax, ymax, zmax } = kernel.getBoundingBox(handle, { precise: false, useTriangulation: false });
    if (![xmin, ymin, zmin, xmax, ymax, zmax].every(Number.isFinite)) return null;
    return ([x, y, z]) => Math.hypot(Math.max(0, xmin - x, x - xmax), Math.max(0, ymin - y, y - ymax), Math.max(0, zmin - z, z - zmax));
  } catch {
    return null;
  }
}

function distanceBetween(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function difference(a, b) {
  return a.map((value, i) => value - b[i]);
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross([ax, ay, az], [bx, by, bz]) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function xyz({ x, y, z }) {
  return [x, y, z];
}
