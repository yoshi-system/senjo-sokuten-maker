import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { readIgesModel } from '../src/iges-kernel.js';
import { createArcLengthCurve } from '../src/arc-length.js';
import { defaultPlacement, planPlacement } from '../src/point-placement.js';
import { createTestKernel } from './test-kernel.mjs';
import { placementToleranceMm } from './placement-accuracy.mjs';

let kernel;
let maxErrorMm = 0;
before(async () => { kernel = await createTestKernel(); });
after(() => {
  kernel?.[Symbol.dispose]();
  console.log('Maximum IGES position error against analytic references:', maxErrorMm, 'mm');
});

async function fixture(name) {
  return readFile(new URL(`../examples/iges/${name}.igs`, import.meta.url));
}

async function withModel(name, check) {
  const allocated = kernel.shapeCount;
  const model = readIgesModel(kernel, await fixture(name));
  try {
    assert.equal(model.schema, 'IGES');
    check(model);
  } finally {
    model.dispose();
    assert.equal(kernel.shapeCount, allocated);
    assert.equal(kernel.getRawModule().FS.analyzePath('/senjo-import.igs').exists, false);
  }
}

function assertPoint(actual, expected) {
  const error = Math.hypot(...actual.map((value, axis) => value - expected[axis]));
  assert(error <= placementToleranceMm, `${actual} differs from ${expected} by ${error} mm`);
  maxErrorMm = Math.max(maxErrorMm, error);
}

// Exact integral of the speed of [200 + 100t, 200t(1-t), 30].
function splinePrimitive(t) {
  const v = 400 * t - 200;
  return (v * Math.hypot(100, v) + 10000 * Math.asinh(v / 100)) / 800;
}

function trimmedSplinePoint(distance) {
  const from = splinePrimitive(0.2);
  let low = 0.2;
  let high = 0.8;
  for (let n = 0; n < 48; n++) {
    const trial = (low + high) / 2;
    if (splinePrimitive(trial) < from + distance) low = trial;
    else high = trial;
  }
  const t = (low + high) / 2;
  return [200 + 100 * t, 200 * t * (1 - t), 30];
}

test('IGES line, quarter arc and trimmed spline match analytic placement and remainders', async () => {
  await withModel('mm-curves', model => {
    assert.equal(model.unit.label, 'mm');
    assert.equal(model.edgeCount, 3);
    assert.deepEqual(model.rows.map(edge => edge.kind).sort(), ['bspline', 'circle', 'line']);
    const refs = {
      line: [100, distance => [10 + distance, 20, 30]],
      circle: [5 * Math.PI, distance => [120 + 10 * Math.cos(distance / 10), 10 * Math.sin(distance / 10), 30]],
      bspline: [splinePrimitive(0.8) - splinePrimitive(0.2), trimmedSplinePoint],
    };
    for (const row of model.rows) {
      const [length, expected] = refs[row.kind];
      const arc = createArcLengthCurve(kernel, row);
      assertPoint(row.direction.start, expected(0));
      assertPoint(row.direction.end, expected(length));
      if (row.kind === 'bspline') {
        assert(Math.abs(row.range.first - 0.2) < 1e-10);
        assert(Math.abs(row.range.last - 0.8) < 1e-10);
      }
      assert(Math.abs(arc.lengthMm - length) <= placementToleranceMm, row.kind);
      const counted = planPlacement(arc, { ...defaultPlacement, count: 5 });
      for (let i = 0; i < 5; i++) assertPoint(counted.pointAt(i).position, expected(length * i / 4));
      const pitched = planPlacement(arc, { mode: 'pitch', pitchMm: 7, includeStart: false, includeEnd: false });
      assert.equal(pitched.pointCount, Math.floor(length / 7));
      assert.equal(pitched.startRemainderMm, 7);
      assert(Math.abs(pitched.endRemainderMm - (length % 7)) <= placementToleranceMm);
      for (let i = 0; i < pitched.pointCount; i++) assertPoint(pitched.pointAt(i).position, expected((i + 1) * 7));
    }
  });
});

test('IGES honors inch conversion and world placement', async () => {
  await withModel('inch-line', model => {
    const [line] = model.rows;
    assert.equal(model.unit.label, 'inch');
    assertPoint(line.direction.start, [25.4, 50.8, 76.2]);
    assertPoint(line.direction.end, [50.8, 50.8, 76.2]);
    assert(Math.abs(line.lengthMm - 25.4) < 1e-8);
  });
  await withModel('placed-line', model => {
    const [line] = model.rows;
    assertPoint(line.direction.start, [90, 201, 303]);
    assertPoint(line.direction.end, [90, 301, 303]);
  });
});

test('IGES excludes face edges and keeps the direction of an independent decreasing line', async () => {
  await withModel('mixed-face-and-wire', model => {
    assert.equal(model.faceCount, 1);
    assert.equal(model.edgeCount, 5);
    const boundary = model.rows.filter(row => row.boundary);
    assert.equal(boundary.length, 4);
    assert(boundary.every(row => row.direction === null));
    const [line] = model.rows.filter(row => row.direction);
    assert.equal(line.lineNumber, 1);
    assertPoint(line.direction.start, [110, 20, 30]);
    assertPoint(line.direction.end, [10, 20, 30]);
  });
});

test('malformed and unsupported-scale IGES leave no temporary file or handles', async () => {
  const beforeCount = kernel.shapeCount;
  assert.throws(() => readIgesModel(kernel, Buffer.from('invalid IGES')), /IGES/);
  const scaled = (await fixture('translated-line')).toString('ascii').replace('1.0,2,', '2.0,2,');
  assert.throws(() => readIgesModel(kernel, Buffer.from(scaled)), /モデル倍率/);
  assert.equal(kernel.shapeCount, beforeCount);
  assert.equal(kernel.getRawModule().FS.analyzePath('/senjo-import.igs').exists, false);
  await withModel('translated-line', model => assert.equal(model.edgeCount, 1));
});
