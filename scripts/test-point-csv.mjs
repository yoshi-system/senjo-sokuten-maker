import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { encodePointCsv, readPointCsv } from '../src/point-csv.js';
import { hasSpreadsheetFormulaRisk } from '../src/point-names.js';
import { createPointMatcher, validatePoint } from '../src/point-validation.js';
import { readStepModel } from '../src/step-kernel.js';
import { createTestKernel } from './test-kernel.mjs';

const header = 'record_type,line_id,point_name,X,Y,Z,start_remainder_mm,end_remainder_mm';

test('spreadsheet formula risk follows the first non-space point-name character', () => {
  for (const name of ['=1+1', ' +1', '\t-2', '@SUM(1)']) assert(hasSpreadsheetFormulaRisk(name));
  for (const name of ['P0001', '点 = 1', '', null]) assert(!hasSpreadsheetFormulaRisk(name));
});

test('CSV quotes text and emits coordinates, remainders and zero-point summaries', () => {
  const point = { name: '基準, "A"\n続き', position: [25, -0, 3.1234567] };
  const lines = [
    { id: '線,1', startRemainderMm: 25, endRemainderMm: 10, points: [point] },
    { id: 'LINE_2', startRemainderMm: 0, endRemainderMm: 100, points: [] },
    { id: 'LINE_3', points: [
      { name: '明示的無効', position: [1, 2, 3], valid: false },
      { name: '不正座標', position: [1, NaN, 3] },
      { name: '取込点', position: [0, 1, 2], valid: true },
    ] },
  ];
  assert.equal(encodePointCsv(lines), '\ufeff' + [
    header,
    'POINT,"線,1","基準, ""A""\n続き",25.000000,0.000000,3.123457,25.000000,10.000000',
    'LINE_SUMMARY,LINE_2,,,,,0.000000,100.000000',
    'POINT,LINE_3,取込点,0.000000,1.000000,2.000000,,',
    '',
  ].join('\r\n'));
  assert.equal(encodePointCsv([], { bom: false }), header + '\r\n');
});

test('CSV keeps text and coordinates verbatim, drops summaries, and reports malformed rows', () => {
  const fixture = '\ufeff' + [header,
    'POINT,IGNORE,"名前, ""引用""\r\n次の行",+1.0000000, 2e0 ,3.9,1000,1000',
    'LINE_SUMMARY,IGNORE,,,,,5,6',
    'POINT,IGNORE,"不正"X,0,1,2,,',
    'POINT,IGNORE,列違い,0,1',
    'POINT,IGNORE,非有限,1e999,NaN, ,0,0',
    'OTHER,IGNORE,種別,0,1,2,,',
    'POINT,IGNORE,"閉じていない',
  ].join('\r\n');
  const points = readPointCsv(fixture);
  assert.equal(points.length, 6);
  assert.deepEqual(points[0], { line: 2, name: '名前, "引用"\r\n次の行', positionText: ['+1.0000000', ' 2e0 ', '3.9'], position: [1, 2, 3.9], reason: '' });
  assert.deepEqual(points.slice(1).map(point => point.line), [5, 6, 7, 8, 9]);
  assert(points.slice(1).every(point => point.position === null));
  assert.match(points[1].reason, /引用符の位置/);
  assert.match(points[2].reason, /列数/);
  assert.deepEqual(points[3].positionText, ['1e999', 'NaN', ' ']);
  assert.match(points[4].reason, /レコード種別/);
  assert.match(points[5].reason, /閉じられていません/);
  assert.deepEqual(readPointCsv('Z,点名,Y,X\n3,ok,2,1\n')[0].position, [1, 2, 3]);
  assert.throws(() => readPointCsv('X,Y,Z,X,point_name\n'), /列を1つずつ/);
  assert.throws(() => readPointCsv('X,Y,Z\n'), /列を1つずつ/);
  assert.throws(() => readPointCsv('"X,Y,Z\n'), /ヘッダー/);
});

test('CSV distances use bounded world curves and exclude face edges and invalid rows', async () => {
  const k = await createTestKernel();
  const step = name => readFile(new URL(`../examples/step/${name}.step`, import.meta.url));
  const name = 'wireframe-curves';
  const model = readStepModel(k, await step(name));
  const mixed = readStepModel(k, await step('mixed-solid-and-wire'));
  const closed = readStepModel(k, await step('closed-circle'));
  try {
    const matcher = createPointMatcher(k, model.rows);
    function check(position, reason, line, distanceMm, match = matcher, tolerance = 0.001) {
      const value = validatePoint({ position, reason: '' }, match.match(position), tolerance);
      assert.equal(value.reason, reason, position.join(','));
      assert.equal(value.hit.row.lineNumber, line);
      assert(Math.abs(value.hit.distanceMm - distanceMm) < 1e-8, `${value.hit.distanceMm} instead of ${distanceMm}`);
      assert.equal(value.valid, ['線上', '許容値内'].includes(reason));
      return value;
    }
    check([30, 0, 0], '線上', 1, 0);
    check([40, 0.0005, 0], '許容値内', 1, 0.0005);
    check([40, 0.002, 0], '許容値超過', 1, 0.002);
    check([-0.0005, 0, 0], '線端の範囲外', 1, 0.0005);
    check([100.0005, 0, 0], '線端の範囲外', 1, 0.0005);
    check([127.0710678118655, 7.0710678118654755, 0.0005], '許容値内', 2, 0.0005);
    check([130, -0.0005, 0], '線端の範囲外', 2, 0.0005);
    check([120, 0, 0], '許容値超過', 2, 10);
    check([50, 20, 0.0005], '許容値内', 3, 0.0005);
    check([-0.0005, 20, 0], '線端の範囲外', 3, 0.0005);
    check([0, 0, 0], '線端の範囲外', 1, 30, createPointMatcher(k, mixed.rows));
    check([0, -10, 0], '線上', 1, 0, createPointMatcher(k, closed.rows));
    assert.equal(validatePoint({ reason: '不正XYZ' }, null, 0.001).valid, false);
    assert.equal(validatePoint({ reason: '' }, createPointMatcher(k, []).match([0, 0, 0]), 0.001).reason, '測定対象の線がありません。');
    assert.throws(() => validatePoint({ reason: '' }, matcher.match([50, 0, 0]), -1), /許容値/);

    const sample = new URL('../examples/csv/measurement-points.csv', import.meta.url);
    const points = readPointCsv(await readFile(sample, 'utf8'));
    assert.equal(points.length, 6);
    assert(points.every(point => validatePoint(point, matcher.match(point.position), 0.001).valid));
  } finally {
    closed.dispose();
    mixed.dispose();
    model.dispose();
    k[Symbol.dispose]();
  }
});

test('exported six-decimal endpoints round-trip without a range error', async () => {
  const uri = new URL('../examples/step/ap214-line.step', import.meta.url);
  const source = (await readFile(uri, 'utf8'))
    .replace("#18 = CARTESIAN_POINT('',(0.,", "#18 = CARTESIAN_POINT('',(10.0000004,")
    .replace("#21 = CARTESIAN_POINT('',(0.,", "#21 = CARTESIAN_POINT('',(10.0000004,")
    .replace("#22 = CARTESIAN_POINT('',(100.,", "#22 = CARTESIAN_POINT('',(110.0000004,");
  const kernel = await createTestKernel();
  const model = readStepModel(kernel, new TextEncoder().encode(source));
  try {
    const csv = encodePointCsv([{ id: 'LINE_1', points: [{ name: '端点', position: model.rows[0].direction.start }] }]);
    const [point] = readPointCsv(csv);
    const matcher = createPointMatcher(kernel, model.rows);
    const match = matcher.match(point.position);
    const result = validatePoint(point, match, 0.001);
    assert(result.valid);
    assert.equal(result.reason, '許容値内');
    assert.deepEqual(point.position, [10, 0, 0]);
    assert.deepEqual(point.positionText, ['10.000000', '0.000000', '0.000000']);
    assert(Math.abs(result.hit.distanceMm - 0.0000004) < 1e-12);
    assert.equal(validatePoint(point, match, 0.0000001).reason, '許容値超過');
    const beyond = { position: [9.9999995, 0, 0], reason: '' };
    assert.equal(validatePoint(beyond, matcher.match(beyond.position), 0.001).reason, '線端の範囲外');
  } finally {
    model.dispose();
    kernel[Symbol.dispose]();
  }
});
