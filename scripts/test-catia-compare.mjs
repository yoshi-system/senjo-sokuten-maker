import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { placementToleranceMm } from './placement-accuracy.mjs';

const script = fileURLToPath(new URL('./compare-catia-points.mjs', import.meta.url));
const header = 'point_name,X,Y,Z\n';

async function compare(referenceText, actualText) {
  const directory = await mkdtemp(join(tmpdir(), 'catia-compare-'));
  try {
    const reference = join(directory, 'reference.csv');
    const actual = join(directory, 'actual.csv');
    await Promise.all([
      writeFile(reference, referenceText),
      writeFile(actual, actualText),
    ]);
    return spawnSync(process.execPath, [script, reference, actual], { encoding: 'utf8' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('CATIA comparison passes matching points and the 0.001 mm boundary', async () => {
  const reference = `${header}P1,0,0,0\nP2,10,20,30\n`;
  const actual = `${header}P1,0.001,0,0\nP2,10,20,30\n`;
  const result = await compare(reference, actual);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.toleranceMm, placementToleranceMm);
  assert.equal(report.referenceCount, 2);
  assert.equal(report.passed, 2);
  assert.equal(report.points[0].status, 'pass');
});

test('CATIA comparison reports excess error and missing points', async () => {
  const reference = `${header}P1,0,0,0\nP2,10,20,30\n`;
  const actual = `${header}P1,0.0011,0,0\n`;
  const result = await compare(reference, actual);
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.toleranceMm, placementToleranceMm);
  assert.equal(report.passed, 0);
  assert.deepEqual(report.points.map(point => point.status), ['fail', 'missing']);
});

test('CATIA comparison rejects duplicate names and empty references', async () => {
  const duplicate = await compare(`${header}P1,0,0,0\nP1,1,1,1\n`, `${header}P1,0,0,0\n`);
  assert.equal(duplicate.status, 2);
  assert.match(duplicate.stderr, /重複/);

  const empty = await compare(header, `${header}P1,0,0,0\n`);
  assert.equal(empty.status, 2);
  assert.match(empty.stderr, /比較する測点がありません/);
});

test('CATIA comparison rejects non-UTF-8 CSV', async () => {
  const result = await compare(Buffer.from([0x50, 0x31, 0xff, 0x0a]), `${header}P1,0,0,0\n`);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /UTF-8のCSVとして読み取れません/);
});
