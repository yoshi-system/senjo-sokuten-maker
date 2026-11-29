import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { createArcLengthCurve } from '../src/arc-length.js';
import { createMeasurementProject } from '../src/measurement-project.js';
import { createPlacementCalculator } from '../src/placement-calculator.js';
import { defaultPlacement, planPlacement } from '../src/point-placement.js';
import { findPointInterval } from '../src/point-interval.js';
import { readStepModel } from '../src/step-kernel.js';
import { placementToleranceMm as toleranceMm } from './placement-accuracy.mjs';
import { createTestKernel } from './test-kernel.mjs';

let kernel;
let maxPositionError = 0;
let maxLengthError = 0;

before(async () => { kernel = await createTestKernel(); });
after(() => {
  kernel?.[Symbol.dispose]();
  console.log(`Independent reference comparison: max position error ${maxPositionError.toExponential(3)} mm, arc length ${maxLengthError.toExponential(3)} mm`);
});

async function withFixture(name, callback) {
  const source = await readFile(new URL(`../examples/step/${name}.step`, import.meta.url));
  const model = readStepModel(kernel, source);
  try {
    callback(model.rows.filter(row => row.direction));
  } finally {
    model.dispose();
  }
}

function assertPosition(actual, expected) {
  const error = Math.hypot(...actual.map((value, axis) => value - expected[axis]));
  assert(error <= toleranceMm, `${actual} differs from ${expected} by ${error} mm`);
  maxPositionError = Math.max(maxPositionError, error);
}

function assertLength(actual, expected) {
  const error = Math.abs(actual - expected);
  assert(error <= toleranceMm, `${actual} differs from ${expected} by ${error} mm`);
  maxLengthError = Math.max(maxLengthError, error);
}

function materialize(plan) {
  return Array.from({ length: plan.pointCount }, (_, index) => plan.pointAt(index));
}

test('trimmed spline intervals follow curve length in both STEP directions', async () => {
  for (const name of ['rational-multispan-bspline', 'reversed-trimmed-spline']) {
    await withFixture(name, ([line]) => {
      const curve = createArcLengthCurve(kernel, line);
      const positions = [0.2, 0.8].map(fraction => curve.positionAt(curve.lengthMm * fraction));
      const anchors = positions.map(position => ({ lineNumber: line.lineNumber, position })).reverse();
      const interval = findPointInterval(kernel, new Map([[line.lineNumber, line]]), anchors, toleranceMm);
      const trimmed = createArcLengthCurve(kernel, interval);
      assertPosition(interval.direction.start, positions[0]);
      assertPosition(interval.direction.end, positions[1]);
      assertLength(trimmed.lengthMm, 0.6 * curve.lengthMm);
      assertPosition(trimmed.positionAt(trimmed.lengthMm / 2), curve.positionAt(curve.lengthMm / 2));
    });
  }
});

test('intervals can use a shared line when endpoint labels refer to adjacent lines', () => {
  function edge(lineNumber, firstPoint, lastPoint) {
    return {
      kind: 'line', handle: lineNumber, lineNumber, closed: false,
      direction: { start: firstPoint, end: lastPoint, startParameter: 0, endParameter: 1 },
      range: { first: 0, last: 1, firstPoint, lastPoint },
    };
  }
  const first = [0, 0, 0];
  const last = [100, 0, 0];
  const rows = [edge(1, first, [0, 100, 0]), edge(2, first, last), edge(3, last, [100, 100, 0])];
  const lines = new Map(rows.map(row => [row.lineNumber, row]));
  const evaluator = { curvePointAtParam(handle, u) {
    const { firstPoint, lastPoint } = lines.get(handle).range;
    return Object.fromEntries(['x', 'y', 'z'].map((axis, i) => [axis, firstPoint[i] + u * (lastPoint[i] - firstPoint[i])]));
  } };
  const interval = findPointInterval(evaluator, lines, [{ position: first, lineNumber: 1 }, { position: last, lineNumber: 3 }], 0);
  assert.equal(interval.lineNumber, 2);
  assert.deepEqual(interval.direction.start, first);
  assert.deepEqual(interval.direction.end, last);
});

function mmLine(start, end) {
  return { kind: 'line', closed: false, direction: { start: [start, 0, 0], end: [end, 0, 0], startParameter: 0, endParameter: 1 } };
}

test('count places exact endpoints, midpoint and quarter-arc points in STEP direction', async () => {
  await withFixture('wireframe-curves', ([line, circle]) => {
    const straight = createArcLengthCurve(kernel, line);
    const arc = createArcLengthCurve(kernel, circle);
    const first = materialize(planPlacement(straight, { mode: 'count', count: 5 }));
    const second = materialize(planPlacement(arc, { mode: 'count', count: 5 }));
    assertLength(straight.lengthMm, 100);
    assertLength(arc.lengthMm, 5 * Math.PI);
    assert.deepEqual(first.map(point => point.position[0]), [0, 25, 50, 75, 100]);
    for (let i = 0; i < second.length; i++) {
      assertPosition(second[i].position, [120 + 10 * Math.cos(i * Math.PI / 8), 10 * Math.sin(i * Math.PI / 8), 0]);
    }
  });
  await withFixture('reversed-topological-wire', ([line]) => {
    const curve = createArcLengthCurve(kernel, line);
    assert.deepEqual(materialize(planPlacement(curve, { mode: 'count', count: 5 })).map(p => p.position[0]), [100, 75, 50, 25, 0]);
    const pitch = planPlacement(curve, { mode: 'pitch', pitchMm: 30, includeStart: false, includeEnd: false });
    assert.deepEqual(materialize(pitch).map(point => point.position[0]), [70, 40, 10]);
  });
  await withFixture('inch-units', ([line]) => {
    const curve = createArcLengthCurve(kernel, line);
    assertLength(curve.lengthMm, 25.4);
    assertPosition(curve.positionAt(12.7), [22.7, 20, 30]);
  });
});

// Calculated from the STEP control points, weights and knots by SciPy's
// independent B-spline evaluation, integration and root finder. See docs.
const splineReferences = [
  ['wireframe-curves', 107.6957287385014, [[24.510601823063, 28.385118115501, 0], [50, 20, 0], [75.489398176937, 11.614881884499, 0]]],
  ['multispan-bspline', 113.7745868998523, [[22.056714010861, 15.403845796656, 0], [47.990642266564, 10.558972889759, 0], [75.270934786494, 13.791957521984, 0]]],
  ['rational-multispan-bspline', 109.3557071435385, [[26.034806679582, -0.140424495391, 0], [48.823361362470, 1.249473087339, 0], [74.526581661090, 8.763673559908, 0]]],
  ['reversed-trimmed-spline', 107.6957287385014, [[75.489398176937, 11.614881884499, 0], [50, 20, 0], [24.510601823063, 28.385118115501, 0]]],
];

test('independent arc lengths and equal-distance positions match each spline fixture', async () => {
  for (const [name, length, coordinates] of splineReferences) {
    await withFixture(name, rows => {
      const line = rows.find(candidate => candidate.kind === 'bspline');
      const curve = createArcLengthCurve(kernel, line);
      assertLength(curve.lengthMm, length);
      const plan = planPlacement(curve, { mode: 'count', count: 5 });
      for (let index = 0; index < coordinates.length; index++) {
        assertPosition(plan.pointAt(index + 1).position, coordinates[index]);
      }
      // A pitch supplied in absolute mm also uses the independent length,
      // so the expected quarter position is not derived from our own total.
      const pitch = planPlacement(curve, { mode: 'pitch', pitchMm: length / 4, includeStart: false, includeEnd: false });
      assert.equal(pitch.pointCount, 3);
      assertPosition(pitch.pointAt(0).position, coordinates[0]);
    });
  }
});

test('a cropped spline integrates and places points inside its STEP trims', async () => {
  const uri = new URL('../examples/step/wireframe-curves.step', import.meta.url);
  const step = (await readFile(uri, 'utf8')).replace('(#25,#37,#44)', '(#25,#37,#92)')
    .replace(/ENDSEC;\s*END-ISO/, [
      "#90 = CARTESIAN_POINT('',(19.04,28.64,0.));",
      "#91 = CARTESIAN_POINT('',(80.96,11.36,0.));",
      "#92 = TRIMMED_CURVE('',#44,(#90),(#91),.T.,.CARTESIAN.);",
      'ENDSEC;\nEND-ISO',
    ].join('\n'));
  const model = readStepModel(kernel, new TextEncoder().encode(step));
  try {
    const curve = createArcLengthCurve(kernel, model.rows.find(line => line.kind === 'bspline'));
    const plan = planPlacement(curve, { mode: 'count', count: 5 });
    assertLength(curve.lengthMm, 64.8123820233441);
    assertPosition(plan.pointAt(0).position, [19.04, 28.64, 0]);
    assertPosition(plan.pointAt(1).position, [34.932964151957, 25.944723442127, 0]);
    assertPosition(plan.pointAt(4).position, [80.96, 11.36, 0]);
  } finally {
    model.dispose();
  }
});

test('open-line pitch honors both endpoint flags, remainder and zero-point cases', () => {
  const curve = createArcLengthCurve(null, mmLine(0, 100));
  const cases = [
    [30, true, true, [0, 30, 60, 90, 100], 0, 0],
    [30, false, false, [30, 60, 90], 30, 10],
    [25, true, false, [0, 25, 50, 75], 0, 25],
    [25, false, true, [25, 50, 75, 100], 25, 0],
    [200, false, false, [], 0, 100],
    [200, true, false, [0], 0, 100],
    [200, false, true, [100], 100, 0],
  ];
  for (const [pitchMm, includeStart, includeEnd, positions, start, end] of cases) {
    const plan = planPlacement(curve, { mode: 'pitch', pitchMm, includeStart, includeEnd });
    assert.deepEqual(materialize(plan).map(point => point.distanceMm), positions);
    assert.equal(plan.startRemainderMm, start);
    assert.equal(plan.endRemainderMm, end);
  }
  const decimal = createArcLengthCurve(null, mmLine(0, 0.3));
  const plan = planPlacement(decimal, { mode: 'pitch', pitchMm: 0.1, includeStart: true, includeEnd: true });
  assert.deepEqual(materialize(plan).map(point => point.distanceMm), [0, 0.1, 0.2, 0.3]);
});

test('closed circle uses the whole circumference and one seam point', async () => {
  await withFixture('closed-circle', ([line]) => {
    const curve = createArcLengthCurve(kernel, line);
    assertLength(curve.lengthMm, 20 * Math.PI);
    const expected = [[10, 0, 0], [0, 10, 0], [-10, 0, 0], [0, -10, 0]];
    const four = planPlacement(curve, { mode: 'count', count: 4 });
    const points = materialize(four);
    for (let i = 0; i < points.length; i++) assertPosition(points[i].position, expected[i]);
    assertLength(four.endRemainderMm, 5 * Math.PI);
    const one = planPlacement(curve, { mode: 'count', count: 1 });
    assertPosition(one.pointAt(0).position, [10, 0, 0]);

    for (const [includeStart, includeEnd, count] of [[true, true, 4], [true, false, 4], [false, true, 4], [false, false, 3]]) {
      const plan = planPlacement(curve, { mode: 'pitch', pitchMm: 5 * Math.PI, includeStart, includeEnd });
      const points = materialize(plan);
      assert.equal(points.length, count);
      assert.equal(points.filter(point => point.atClosedSeam).length, includeStart || includeEnd ? 1 : 0);
      assertLength(plan.startRemainderMm, includeStart ? 0 : 5 * Math.PI);
      assertLength(plan.endRemainderMm, !includeStart && includeEnd ? 0 : 5 * Math.PI);
    }
  });
});

test('invalid settings and distances are rejected', () => {
  const curve = createArcLengthCurve(null, mmLine(0, 100));
  for (const count of [NaN, Infinity, -2, 0, 1, 2.5]) {
    assert.throws(() => planPlacement(curve, { mode: 'count', count }), /点数は2以上の整数/);
  }
  for (const pitchMm of [NaN, Infinity, -1, 0, -0]) {
    assert.throws(() => planPlacement(curve, { mode: 'pitch', pitchMm }), /ピッチは0より大きい/);
  }
  assert.throws(() => planPlacement(curve, { mode: 'pitch', pitchMm: 1e-20 }), /測点数を表せません/);
  assert.throws(() => planPlacement(curve, { mode: 'count', count: 0x100000000 }), /一覧で扱える範囲/);
  assert.throws(() => curve.positionAt(100.001), /範囲外/);
  assert.throws(() => planPlacement(curve, defaultPlacement).pointAt(-1), /範囲外/);
  assert.throws(() => createArcLengthCurve(null, { kind: 'line', direction: null }), /測定線を選択/);
});

test('generated names stay unique and names at unchanged positions survive recalculation', async () => {
  const project = createMeasurementProject(createPlacementCalculator(null));
  const first = mmLine(0, 100);
  const second = mmLine(100, 200);
  await project.calculate([first], () => true);
  assert.deepEqual(project.placement(first).points.map(point => point.name), ['P0001', 'P0002']);
  project.placement(first).points[0].name = 'P0003';
  await project.calculate([first, second], () => true);
  assert.deepEqual(project.placement(second).points.map(point => point.name), ['P0004', 'P0005']);

  project.setSettings(first, { ...defaultPlacement, count: 3 });
  assert.equal(project.placement(first), null);
  await project.calculate([first, second], () => true);
  assert.deepEqual(project.placement(first).points.map(point => point.name), ['P0003', 'P0006', 'P0002']);
  project.setSettings(second, { ...defaultPlacement, count: -1 });
  await project.calculate([first, second], () => true);
  assert.match(project.placement(second).error, /点数は2以上/);
  assert.equal(project.placement(first).points.length, 3);
  project.setSettings(second, defaultPlacement);
  assert.deepEqual(project.placement(second).points.map(point => point.name), ['P0004', 'P0005']);
});

test('cancelled results stay unpublished and leave numbering unchanged', async () => {
  const project = createMeasurementProject(createPlacementCalculator(null));
  const first = mmLine(0, 100);
  let checks = 0;
  assert.equal(await project.calculate([first], () => ++checks === 1), false);
  assert.equal(project.placement(first), null);
  assert.equal(await project.calculate([first], () => true), true);
  assert.deepEqual(project.placement(first).points.map(point => point.name), ['P0001', 'P0002']);
});
