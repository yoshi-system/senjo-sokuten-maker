import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { readStepModel } from '../src/step-kernel.js';
import { createTestKernel } from './test-kernel.mjs';

let kernel;
let standardLine;
let mixed;
let circle;

before(async () => {
  kernel = await createTestKernel();
  [standardLine, mixed, circle] = await Promise.all([
    fixture('ap214-line'), fixture('mixed-solid-and-wire'), fixture('closed-circle'),
  ]);
});
after(() => kernel?.[Symbol.dispose]());

function fixture(name) {
  return readFile(new URL(`../examples/step/${name}.step`, import.meta.url), 'utf8');
}

function withModel(text, check) {
  const previousCount = kernel.shapeCount;
  const model = load(text);
  try {
    check(model);
  } finally {
    model.dispose();
    assert.equal(kernel.shapeCount, previousCount, 'Model handles are released');
  }
}

function load(text) {
  return readStepModel(kernel, new TextEncoder().encode(text));
}

function assertClose(actual, expected, tolerance = 0.000001) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert(Math.abs(actual[i] - expected[i]) <= tolerance, `${actual} differs from ${expected}`);
  }
}

test('STEP schemas, declared units and mm world coordinates', async () => {
  const cases = [
    ['ap203-line', 'AP203', 'mm', [0, 0, 0], [100, 0, 0], 100],
    ['ap214-line', 'AP214', 'mm', [0, 0, 0], [100, 0, 0], 100],
    ['ap242-line', 'AP242', 'mm', [0, 0, 0], [100, 0, 0], 100],
    ['inch-units', 'AP214', 'inch', [10, 20, 30], [35.4, 20, 30], 25.4],
    ['translated-line', 'AP214', 'mm', [10, 20, 30], [110, 20, 30], 100],
  ];
  for (const [name, schema, unit, start, end, length] of cases) {
    withModel(await fixture(name), model => {
      assert.equal(model.schema, schema);
      assert.equal(model.unit.label, unit);
      assert.equal(model.edgeCount, 1);
      const [line] = model.rows;
      assert.equal(line.lineNumber, 1);
      assertClose(line.direction.start, start);
      assertClose(line.direction.end, end);
      assertClose([line.lengthMm], [length]);
    });
  }
});

test('mixed topology excludes every face edge and retains exact independent curves', async () => {
  withModel(mixed, model => {
    assert.equal(model.faceCount, 6);
    assert.equal(model.edgeCount, 13);
    const targets = model.rows.filter(row => row.direction);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].lineNumber, 1);
    assertClose(targets[0].direction.start, [30, 0, 0]);
    assertClose(targets[0].direction.end, [80, 0, 0]);
    assert.equal(model.rows.filter(row => row.boundary && !row.direction).length, 12);
  });
  withModel(mixed.replace('(#11,#15,#345)', '(#11,#15)'), model => {
    assert.equal(model.edgeCount, 12);
    assert(model.rows.every(row => row.boundary && !row.direction));
  });
  withModel(await fixture('wireframe-curves'), model => {
    assert.deepEqual(model.rows.map(row => [row.lineNumber, row.kind]), [[1, 'line'], [2, 'circle'], [3, 'bspline']]);
    const [, arc] = model.rows;
    assertClose([arc.lengthMm], [5 * Math.PI]);
  });
});

test('direction follows STEP for verified reverse and closed curves', async () => {
  for (const [name, y] of [['reversed-topological-wire', 0], ['reversed-trimmed-curve', 0], ['reversed-trimmed-spline', 20]]) {
    withModel(await fixture(name), model => {
      const [line] = model.rows;
      assertClose(line.direction.start, [100, y, 0]);
      assertClose(line.direction.end, [0, y, 0]);
      const { x, y: actualY, z } = kernel.curvePointAtParam(line.handle, line.direction.startParameter);
      assertClose([x, actualY, z], [100, y, 0]);
    });
  }
  withModel(circle, model => {
    const [line] = model.rows;
    assert(line.closed);
    assertClose(line.direction.start, [10, 0, 0]);
    assertClose(line.direction.end, [10, 0, 0]);
    const { startParameter, endParameter } = line.direction;
    const { x, y, z } = kernel.curvePointAtParam(line.handle, startParameter + (endParameter - startParameter) / 4);
    assertClose([x, y, z], [0, 10, 0]);
  });
  const reversedArc = (await fixture('wireframe-curves'))
    .replace("'quarter circle arc',#34,(#35),(#36),.T.,.CARTESIAN.", "'quarter circle arc',#34,(#35),(#36),.F.,.CARTESIAN.");
  withModel(reversedArc, model => {
    const arc = model.rows.find(line => line.kind === 'circle');
    assert.equal(arc.direction, null);
    assert.match(arc.reason, /弧の向きをSTEPと照合できません/);
    assert.equal(model.rows.filter(line => line.direction).length, 2);
  });
});

test('uncertain directions and unsupported curves remain visible and excluded', () => {
  withModel(standardLine.replace('(#21,PARAMETER_VALUE(0.))', '(PARAMETER_VALUE(0.))'), model => {
    const [line] = model.rows;
    assert.equal(line.direction, null);
    assert.match(line.reason, /向きを確定/);
  });
  const conflicting = standardLine.replace('(#21,PARAMETER_VALUE(0.)),(#22,', '(#22,PARAMETER_VALUE(0.)),(#21,');
  withModel(conflicting, model => {
    const [line] = model.rows;
    assert.equal(line.direction, null);
    assert.match(line.reason, /座標とパラメーターが一致せず/);
  });
  const duplicate = standardLine.replace("GEOMETRIC_CURVE_SET('',(#16))", "GEOMETRIC_CURVE_SET('',(#16,#99))")
    .replace(/ENDSEC;\s*END-ISO/, "#99 = TRIMMED_CURVE('',#17,(#21),(#22),.T.,.CARTESIAN.);\nENDSEC;\nEND-ISO");
  withModel(duplicate, model => {
    assert.equal(model.edgeCount, 2);
    assert(model.rows.every(row => !row.direction && /一意に対応付け/.test(row.reason)));
  });
  withModel(circle.replace("CIRCLE('',#18,10.)", "ELLIPSE('',#18,10.,5.)"), model => {
    const [line] = model.rows;
    assert.equal(line.kind, 'ellipse');
    assert.equal(line.direction, null);
    assert.match(line.reason, /対応していません/);
  });
});

test('unverified units, placements and malformed input fail without allocating usable geometry', async () => {
  const inch = await fixture('inch-units');
  const bad = [
    ['invalid STEP', /ISO 10303-21/],
    [standardLine.replace('AUTOMOTIVE_DESIGN', 'UNKNOWN_SCHEMA'), /スキーマ/],
    [standardLine.replace('SI_UNIT(.MILLI.,.METRE.)', 'SI_UNIT(.MILLI.,.UNKNOWN.)'), /長さ単位/],
    [standardLine.replace(/GLOBAL_UNIT_ASSIGNED_CONTEXT\(\s*\(#24,#25,#26\)\)/, ''), /長さ単位/],
    [inch.replace('LENGTH_MEASURE_WITH_UNIT(25.4,#27)', 'LENGTH_MEASURE_WITH_UNIT(24.4,#27)'), /長さ単位/],
    [standardLine.replace("#12 = CARTESIAN_POINT('',(0.,0.,0.))", "#12 = CARTESIAN_POINT('',(1.,0.,0.))"), /ワールド座標/],
    [standardLine.replace("#15 = GEOMETRIC_CURVE_SET('',(#16))", "#15 = MAPPED_ITEM('',#16,#11)"), /配置変換 MAPPED_ITEM/],
    [standardLine.replace('(#21,PARAMETER_VALUE', '(#999,PARAMETER_VALUE'), /参照 #999/],
    [standardLine.replace('END-ISO-10303-21;', ''), /DATAセクション|構文/],
    [standardLine.replace("#22 = CARTESIAN_POINT('',(100.,0.,0.))", "#22 = CARTESIAN_POINT('',(110.,0.,0.))"), /端点をワールド座標で照合/],
  ];
  for (const [text, message] of bad) {
    assert.throws(() => load(text), message);
    assert.equal(kernel.shapeCount, 0);
  }
  const named = standardLine.replace("TRIMMED_CURVE('',", "TRIMMED_CURVE('name ''with; #123'' and /* text */',");
  withModel('/* #999 = IGNORED(); */\n' + named, model => assert.equal(model.rows[0].lineNumber, 1));
});

test('disposing a model twice preserves shapes owned by other operations', () => {
  const model = load(standardLine);
  const extra = kernel.makeBox(1, 1, 1);
  try {
    model.dispose();
    model.dispose();
    assert.equal(kernel.shapeCount, 1);
    assert.equal(kernel.subShapeCount(extra, 'edge'), 12);
  } finally {
    kernel.release(extra);
    model.dispose();
  }
});
