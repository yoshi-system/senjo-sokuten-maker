import { parsePart21 } from './step-part21.js';
import { samePoint } from './step-directions.js';

const shapeRepresentations = new Set([
  'SHAPE_REPRESENTATION',
  'ADVANCED_BREP_SHAPE_REPRESENTATION',
  'MANIFOLD_SURFACE_SHAPE_REPRESENTATION',
  'GEOMETRICALLY_BOUNDED_WIREFRAME_SHAPE_REPRESENTATION',
  'EDGE_BASED_WIREFRAME_SHAPE_REPRESENTATION',
  'GEOMETRICALLY_BOUNDED_SURFACE_SHAPE_REPRESENTATION',
]);
const placementEntities = new Set([
  'MAPPED_ITEM', 'ITEM_DEFINED_TRANSFORMATION', 'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION',
  'FUNCTIONALLY_DEFINED_TRANSFORMATION', 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION',
  'CARTESIAN_TRANSFORMATION_OPERATOR', 'CARTESIAN_TRANSFORMATION_OPERATOR_2D',
  'CARTESIAN_TRANSFORMATION_OPERATOR_3D',
]);
const surfaceItems = new Set([
  'MANIFOLD_SOLID_BREP', 'FACETED_BREP', 'BREP_WITH_VOIDS', 'SHELL_BASED_SURFACE_MODEL',
  'OPEN_SHELL', 'CLOSED_SHELL', 'ADVANCED_FACE', 'FACE_SURFACE',
]);
const curveKinds = new Map([
  ['LINE', 'line'], ['CIRCLE', 'circle'], ['B_SPLINE_CURVE_WITH_KNOTS', 'bspline'],
  ['ELLIPSE', 'ellipse'], ['HYPERBOLA', 'hyperbola'], ['PARABOLA', 'parabola'],
  ['BEZIER_CURVE', 'bezier'], ['OFFSET_CURVE_3D', 'offset'],
]);
const supportedKinds = new Set(['line', 'circle', 'bspline']);
const metricUnits = new Map([
  ['.MICRO.', ['µm', 0.001]], ['.MILLI.', ['mm', 1]], ['.CENTI.', ['cm', 10]],
  ['.DECI.', ['dm', 100]], ['$', ['m', 1000]], ['.KILO.', ['km', 1e6]],
]);

export function readStepMetadata(text) {
  const { schema, entities } = parsePart21(text);
  const args = (id, type) => entities.get(id)?.get(type);
  const curves = new Map();
  const boundaryEdges = new Set();
  const faces = new Set();
  const visitedTopology = new Set();
  const contexts = new Set();
  const items = new Set();

  for (const [id, parts] of entities) {
    for (const [type, values] of parts) {
      if (placementEntities.has(type)) {
        throw new Error(`配置変換 ${type}（${id}）のワールド座標を確定できません。`);
      }
      if (!type.endsWith('SHAPE_REPRESENTATION')) continue;
      if (!shapeRepresentations.has(type) || !Array.isArray(values[1])) {
        throw new Error(`形状表現 ${type}（${id}）に対応していません。`);
      }
      contexts.add(values[2]);
      for (const item of values[1]) items.add(item);
    }
  }
  if (contexts.size === 0 || items.size === 0) {
    throw new Error('STEPの3D形状表現を確認できません。');
  }

  const units = [...contexts].map(context => readContextUnit(entities, context));
  const unit = units[0];
  if (units.some(other => other.mmPerUnit !== unit.mmPerUnit)) {
    throw new Error('STEPに異なる長さ単位の3D表現が混在しています。');
  }
  const radians = [...contexts].every(context => hasRadianAngles(entities, context));

  function point(id) {
    const values = args(id, 'CARTESIAN_POINT')?.[1];
    if (!isVector(values)) return null;
    const world = values.map(value => value * unit.mmPerUnit);
    return isVector(world) ? world : null;
  }

  function circleInfo(id) {
    const circle = args(id, 'CIRCLE');
    const placement = args(circle?.[1], 'AXIS2_PLACEMENT_3D');
    const center = point(placement?.[1]);
    const axis = placement?.[2] === '$' ? [0, 0, 1] : normalize(args(placement?.[2], 'DIRECTION')?.[1]);
    const radius = circle?.[2] * unit.mmPerUnit;
    if (!center || !axis || !Number.isFinite(radius) || radius <= 0) return null;
    const reference = args(placement[3], 'DIRECTION')?.[1];
    const yAxis = isVector(reference) ? normalize(cross(axis, reference)) : null;
    return { center, axis, radius, xAxis: yAxis ? cross(yAxis, axis) : null, yAxis };
  }

  function addCurve(id, basis, endpoints, sense, circleSense = sense, geometryId = id) {
    const parts = entities.get(basis);
    const type = [...(parts?.keys() ?? [])].find(component => curveKinds.has(component)) ?? entityType(parts);
    const kind = curveKinds.get(type) ?? null;
    let reason = '';
    if (!supportedKinds.has(kind)) reason = `曲線 ${type} の点配置に対応していません。`;
    else if (endpoints?.some(endpoint => !endpoint) || !endpoints || !['.T.', '.F.'].includes(sense)) {
      reason = 'STEPから始点・終点の向きを確定できません。';
    }
    const [start, end] = endpoints ?? [null, null];
    const circle = kind === 'circle' ? circleInfo(basis) : null;
    const curve = {
      id, geometryId, type, kind, start: sense === '.F.' ? end : start, end: sense === '.F.' ? start : end,
      circle: circle && ['.T.', '.F.'].includes(circleSense) ? { ...circle, forward: circleSense === '.T.' } : null,
      required: supportedKinds.has(kind), reason,
    };
    curves.set(id, curve);
    return curve;
  }

  function readCurve(id) {
    const trim = args(id, 'TRIMMED_CURVE');
    if (trim) {
      const first = trimPoint(trim[2]);
      const last = trimPoint(trim[3]);
      const curve = addCurve(id, trim[1], [first.position, last.position], trim[4]);
      if (!curve.reason && trim[5] !== '.CARTESIAN.') verifyParameterTrim(curve, trim, first, last);
      return;
    }
    const simpleSpline = args(id, 'B_SPLINE_CURVE_WITH_KNOTS');
    if (simpleSpline) {
      const complexSpline = args(id, 'B_SPLINE_CURVE');
      const [degree, poles, , closed] = complexSpline ?? simpleSpline.slice(1);
      const multiplicities = simpleSpline[complexSpline ? 0 : 6];
      // Control points describe the evaluated endpoints only at clamped knots.
      const clamped = closed === '.F.' && Array.isArray(multiplicities)
        && multiplicities[0] === degree + 1 && multiplicities.at(-1) === degree + 1;
      addCurve(id, id, clamped && Array.isArray(poles) ? [point(poles[0]), point(poles.at(-1))] : null, '.T.');
      return;
    }
    const circle = circleInfo(id);
    if (circle?.xAxis) {
      const start = circle.center.map((value, i) => value + circle.radius * circle.xAxis[i]);
      addCurve(id, id, [start, start], '.T.');
      return;
    }
    addCurve(id, id, null, null);
  }

  function trimPoint(values) {
    const choices = Array.isArray(values) ? values : [];
    const positions = choices.map(point).filter(Boolean);
    const parameters = choices.filter(value => value?.type === 'PARAMETER_VALUE').map(value => value.args[0]);
    return {
      position: positions.length === 1 ? positions[0] : null,
      parameter: parameters.length === 1 && Number.isFinite(parameters[0]) ? parameters[0] : null,
    };
  }

  function verifyParameterTrim(curve, trim, first, last) {
    if (trim[5] === '.UNSPECIFIED.' && first.parameter === null && last.parameter === null) return;
    if (!['.PARAMETER.', '.UNSPECIFIED.'].includes(trim[5]) || first.parameter === null || last.parameter === null) {
      curve.reason = 'トリムの座標とパラメーターの対応を確認できません。';
      return;
    }
    if (curve.kind === 'bspline') {
      curve.parameterTrim = [first, last];
      return;
    }
    if (![first, last].every(({ position, parameter }) => {
      const expected = evaluateTrimParameter(trim[1], curve, parameter);
      return expected && samePoint(position, expected);
    })) curve.reason = 'トリムの座標とパラメーターが一致せず、方向を確定できません。';
  }

  function evaluateTrimParameter(basis, curve, parameter) {
    if (curve.kind === 'line') {
      const line = args(basis, 'LINE');
      const origin = point(line[1]);
      const vector = args(line[2], 'VECTOR');
      const direction = normalize(args(vector?.[1], 'DIRECTION')?.[1]);
      const scale = vector?.[2] * unit.mmPerUnit;
      return origin && direction && scale > 0 && Number.isFinite(scale)
        ? origin.map((value, i) => value + parameter * scale * direction[i])
        : null;
    }
    const circle = curve.circle;
    if (!radians || !circle?.xAxis) return null;
    const x = circle.radius * Math.cos(parameter);
    const y = circle.radius * Math.sin(parameter);
    return circle.center.map((value, i) => value + x * circle.xAxis[i] + y * circle.yAxis[i]);
  }

  function readWire(id) {
    for (const setId of entityList(args(id, 'EDGE_BASED_WIREFRAME_MODEL')[1], id)) {
      const set = args(setId, 'CONNECTED_EDGE_SET');
      for (const edgeId of entityList(set?.[1], setId)) {
        const oriented = args(edgeId, 'ORIENTED_EDGE');
        const edge = args(oriented?.[3], 'EDGE_CURVE');
        if (!edge) throw new Error(`ワイヤー ${edgeId} のエッジ形状を確認できません。`);
        const start = point(args(edge[1], 'VERTEX_POINT')?.[1]);
        const end = point(args(edge[2], 'VERTEX_POINT')?.[1]);
        const sense = oriented[4];
        const sameSense = edge[4];
        const circleSense = ['.T.', '.F.'].includes(sense) && ['.T.', '.F.'].includes(sameSense)
          ? (sense === sameSense ? '.T.' : '.F.')
          : null;
        addCurve(edgeId, edge[3], [start, end], sense, circleSense, oriented[3]);
      }
    }
  }

  function collectTopology(root) {
    const pending = [root];
    while (pending.length) {
      const id = pending.pop();
      if (visitedTopology.has(id)) continue;
      visitedTopology.add(id);
      const parts = entities.get(id);
      if (parts.has('EDGE_CURVE') || parts.has('EDGE')) {
        boundaryEdges.add(id);
        continue;
      }
      if (parts.has('ADVANCED_FACE') || parts.has('FACE_SURFACE') || parts.has('FACE')) faces.add(id);
      for (const values of parts.values()) {
        for (const value of values) {
          if (isRef(value)) pending.push(value);
          else if (Array.isArray(value)) {
            for (const child of value) if (isRef(child)) pending.push(child);
          }
        }
      }
    }
  }

  for (const id of entityList([...items], 'SHAPE_REPRESENTATION')) {
    const parts = entities.get(id);
    const placement = parts.get('AXIS2_PLACEMENT_3D');
    if (placement) {
      const origin = point(placement[1]);
      const z = placement[2] === '$' ? [0, 0, 1] : args(placement[2], 'DIRECTION')?.[1];
      const x = placement[3] === '$' ? [1, 0, 0] : args(placement[3], 'DIRECTION')?.[1];
      if (!origin?.every(value => value === 0) || !isPositiveAxis(z, 2) || !isPositiveAxis(x, 0)) {
        throw new Error(`形状表現の配置 ${id} をワールド座標に確定できません。`);
      }
    } else if (parts.has('GEOMETRIC_CURVE_SET') || parts.has('GEOMETRIC_SET')) {
      const [, members] = parts.get('GEOMETRIC_CURVE_SET') ?? parts.get('GEOMETRIC_SET');
      for (const member of entityList(members, id)) {
        if (!entities.get(member).has('CARTESIAN_POINT')) readCurve(member);
      }
    } else if (parts.has('EDGE_BASED_WIREFRAME_MODEL')) {
      readWire(id);
    } else if ([...parts.keys()].some(type => surfaceItems.has(type))) {
      collectTopology(id);
    } else if (!parts.has('CARTESIAN_POINT')) {
      readCurve(id);
    }
  }

  return { schema, unit, curves: [...curves.values()], boundaryCount: boundaryEdges.size, faceCount: faces.size };
}

function readContextUnit(entities, id) {
  const context = entities.get(id);
  const refs = context?.get('GLOBAL_UNIT_ASSIGNED_CONTEXT')?.[0];
  if (context?.get('GEOMETRIC_REPRESENTATION_CONTEXT')?.[0] !== 3 || !Array.isArray(refs)) {
    throw new Error('STEPの3D座標系または長さ単位を確認できません。');
  }
  const lengths = refs.filter(ref => entities.get(ref)?.has('LENGTH_UNIT'));
  const length = lengths.length === 1 ? entities.get(lengths[0]) : null;
  const si = length?.get('SI_UNIT');
  const siUnit = si?.[1] === '.METRE.' ? metricUnits.get(si[0]) : null;
  if (siUnit) return { label: siUnit[0], mmPerUnit: siUnit[1] };

  const conversion = length?.get('CONVERSION_BASED_UNIT');
  if (typeof conversion?.[0] === 'string' && conversion[0].toUpperCase() === "'INCH'") {
    const measure = entities.get(conversion[1]);
    const rate = measure?.get('LENGTH_MEASURE_WITH_UNIT') ?? measure?.get('MEASURE_WITH_UNIT');
    const amount = typeof rate?.[0] === 'number' ? rate[0] :
      (rate?.[0]?.type === 'LENGTH_MEASURE' ? rate[0].args[0] : undefined);
    const reference = entities.get(rate?.[1]);
    const unit = reference?.get('SI_UNIT');
    const refUnit = reference?.has('LENGTH_UNIT') && unit?.[1] === '.METRE.' ? metricUnits.get(unit[0]) : null;
    if (refUnit && Math.abs(amount * refUnit[1] - 25.4) < 1e-9) return { label: 'inch', mmPerUnit: 25.4 };
  }
  throw new Error('STEPの長さ単位をmmに換算できません。');
}

function hasRadianAngles(entities, id) {
  const refs = entities.get(id).get('GLOBAL_UNIT_ASSIGNED_CONTEXT')[0];
  const units = refs.map(ref => entities.get(ref)).filter(parts => parts?.has('PLANE_ANGLE_UNIT'));
  const si = units.length === 1 ? units[0].get('SI_UNIT') : null;
  return si?.[0] === '$' && si[1] === '.RADIAN.';
}

function entityType(parts) {
  return parts?.keys().next().value ?? '不明';
}

function isRef(value) {
  return typeof value === 'string' && value.startsWith('#');
}

function entityList(values, id) {
  if (!Array.isArray(values) || !values.every(isRef)) throw new Error(`${id} の形状参照リストを確認できません。`);
  return values;
}

function isVector(values) {
  return Array.isArray(values) && values.length === 3 && values.every(Number.isFinite);
}

function isPositiveAxis(values, axis) {
  return isVector(values) && values.every((value, index) => index === axis ? value > 0 : value === 0);
}

function normalize(vector) {
  const length = isVector(vector) ? Math.hypot(...vector) : 0;
  return length > 0 && Number.isFinite(length) ? vector.map(value => value / length) : null;
}

function cross([ax, ay, az], [bx, by, bz]) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}
