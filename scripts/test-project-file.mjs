import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { baseName } from '../src/local-download.js';
import { createMeasurementProject } from '../src/measurement-project.js';
import { createPlacementCalculator } from '../src/placement-calculator.js';
import { defaultPlacement } from '../src/point-placement.js';
import { encodeProjectFile, identifyModelFile, prepareProjectRestore, readProjectFile } from '../src/project-file.js';

const bytes = new TextEncoder().encode('same STEP payload');
const payloadIdentity = await identifyModelFile('original.step', bytes);
const calculatePlacement = createPlacementCalculator(null);

function straight(lineNumber, y) {
  return { lineNumber, kind: 'line', lengthMm: 100, closed: false,
    direction: { start: [0, y, 0], end: [100, y, 0], startParameter: 0, endParameter: 100 },
  };
}

async function savedFixture() {
  const lines = [straight(1, 0), straight(2, 10), straight(3, 20)];
  const project = createMeasurementProject(calculatePlacement);
  project.setSettings(lines[0], { ...defaultPlacement, count: 3 });
  project.setSettings(lines[1], { ...defaultPlacement, mode: 'pitch', pitchMm: 30, includeStart: false, includeEnd: false });
  project.setSettings(lines[2], { ...defaultPlacement, count: NaN });
  await project.calculate(lines.slice(0, 2), () => true);
  project.placement(lines[0]).points[1].name = '基準, "A"';
  project.placement(lines[1]).points[0].name = '非選択の名前';
  const text = encodeProjectFile(payloadIdentity, lines, { project, prefix: '基準_', selected: [lines[0], lines[2]] });
  return { text, lines, project };
}

test('identity is the SHA-256 and byte count of the original data', () => {
  assert.deepEqual(payloadIdentity, { name: 'original.step', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
});

test('restore checks identity, remaps matching lines and restores generated names and serial', async () => {
  const { text, lines, project } = await savedFixture();
  const saved = readProjectFile(text);
  assert.deepEqual(saved.model, payloadIdentity);
  assert.deepEqual(saved.lines[0].start, [0, 0, 0]);
  assert.deepEqual(saved.lines[0].end, [100, 0, 0]);
  assert.equal(saved.lines[0].lengthMm, 100);
  assert.equal(saved.lines[0].kind, 'line');
  assert.equal(saved.lines[0].id, '基準_1');
  assert.equal(saved.lines[2].pointNames, null);
  assert.equal(saved.lines[2].settings.count, null);
  const renamed = await identifyModelFile('renamed.step', bytes);
  const result = await prepareProjectRestore(saved, renamed, lines, calculatePlacement, () => true);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.prefix, '基準_');
  assert.deepEqual(result.selected, [lines[0], lines[2]]);
  assert.equal(result.project.nextSerial, project.nextSerial);
  for (const line of lines) assert.deepEqual(result.project.settings(line), project.settings(line));
  assert.equal(result.project.placement(lines[0]).points[1].name, '基準, "A"');
  assert.equal(result.project.placement(lines[1]).points[0].name, '非選択の名前');
  assert.deepEqual(result.project.placement(lines[0]).points.map(point => point.position), [[0, 0, 0], [50, 0, 0], [100, 0, 0]]);
  assert.equal(result.project.placement(lines[2]), null);
  result.project.setSettings(lines[2], defaultPlacement);
  await result.project.calculate([lines[2]], () => true);
  assert.deepEqual(result.project.placement(lines[2]).points.map(point => point.name), ['P0007', 'P0008']);
});

test('the same filename and byte size cannot restore onto different data', async () => {
  const { text, lines } = await savedFixture();
  const different = new Uint8Array(bytes);
  different[0] ^= 1;
  const other = await identifyModelFile(payloadIdentity.name, different);
  assert.equal(other.name, payloadIdentity.name);
  assert.equal(other.size, payloadIdentity.size);
  await assert.rejects(prepareProjectRestore(readProjectFile(text), other, lines, calculatePlacement, () => true), /元モデル original.step と一致しません/);
});

test('unmatched, ambiguous and stale point records never acquire saved names or choices', async () => {
  const { text, lines } = await savedFixture();
  const data = readProjectFile(text);
  data.lines[2].end[0] += 4;
  data.lines[1].pointNames[0].distanceMm += 0.01;
  const result = await prepareProjectRestore(data, payloadIdentity, [...lines, straight(4, 0)], calculatePlacement, () => true);
  assert.equal(result.restoredCount, 1);
  assert.deepEqual(result.selected, []);
  assert.equal(result.project.placement(lines[1]), null);
  assert.equal(result.warnings.length, 3);
  assert.match(result.warnings.find(warning => warning.id === '基準_1').reason, /複数/);
  assert.match(result.warnings.find(warning => warning.id === '基準_2').reason, /測点と一致しません/);
  assert.match(result.warnings.find(warning => warning.id === '基準_3').reason, /形状が一致/);

  const noMatches = await prepareProjectRestore(data, payloadIdentity, [], calculatePlacement, () => true);
  assert.equal(noMatches.project, null);
  assert.equal(noMatches.warnings.length, 3);
});

test('invalid schema, duplicate ids, impossible counts and interrupted restore are handled', async () => {
  const { text, lines } = await savedFixture();
  assert.throws(() => readProjectFile('not JSON'), /JSON/);
  assert.throws(() => readProjectFile(text.replace('"version": 1', '"version": 2')), /対応する形式/);
  assert.throws(() => readProjectFile(text.replace('基準_2', '基準_1')), /重複/);
  assert.throws(() => readProjectFile(text.replace('"size": 17', '"size": -1')), /元モデル情報/);
  assert.throws(() => readProjectFile(text.replace('"includeStart": true', '"includeStart": "true"')), /不正な線/);

  const data = readProjectFile(text);
  data.lines[0].settings.count = 1000000000;
  const result = await prepareProjectRestore(data, payloadIdentity, lines, calculatePlacement, () => true);
  assert.equal(result.project.placement(lines[0]), null);
  assert.match(result.warnings[0].reason, /点数が保存時と一致しません/);
  assert.equal(await prepareProjectRestore(data, payloadIdentity, lines, calculatePlacement, () => false), null);
});

test('download base names drop only the last extension and fall back to senjo', () => {
  assert.equal(baseName('model.step'), 'model');
  assert.equal(baseName('part.v2.igs'), 'part.v2');
  assert.equal(baseName('noext'), 'noext');
  assert.equal(baseName('.step'), 'senjo');
  assert.equal(baseName(''), 'senjo');
});
