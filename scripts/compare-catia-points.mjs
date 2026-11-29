import { readFile } from 'node:fs/promises';
import { decodeUtf8 } from '../src/decode-utf8.js';
import { readPointCsv } from '../src/point-csv.js';
import { decimalRoundoffMm, placementToleranceMm } from './placement-accuracy.mjs';

async function pointsByName(filename) {
  const text = decodeUtf8(await readFile(filename), `${filename} をUTF-8のCSVとして読み取れません。`);
  const byName = new Map();
  for (const point of readPointCsv(text)) {
    if (point.reason) throw new Error(`${filename} ${point.line}行目。${point.reason}`);
    if (!point.name.trim()) throw new Error(`${filename} ${point.line}行目に点名がありません。`);
    if (byName.has(point.name)) throw new Error(`${filename} で点名 ${JSON.stringify(point.name)} が重複しています。`);
    byName.set(point.name, point.position);
  }
  return byName;
}

try {
  const [referenceFile, actualFile, extra] = process.argv.slice(2);
  if (!referenceFile || !actualFile || extra !== undefined) {
    throw new Error('node scripts/compare-catia-points.mjs CATIA参照CSV アプリ出力CSV');
  }
  const [reference, actual] = await Promise.all([pointsByName(referenceFile), pointsByName(actualFile)]);
  if (reference.size === 0) throw new Error('CATIA参照CSVに比較する測点がありません。');

  const points = [];
  for (const [name, expectedMm] of reference) {
    const actualMm = actual.get(name);
    if (!actualMm) {
      points.push({ name, expectedMm, status: 'missing' });
      continue;
    }
    const errorMm = Math.hypot(...actualMm.map((value, axis) => value - expectedMm[axis]));
    const status = errorMm <= placementToleranceMm + decimalRoundoffMm ? 'pass' : 'fail';
    points.push({ name, expectedMm, actualMm, errorMm, status });
  }
  const passed = points.filter(point => point.status === 'pass').length;
  console.log(JSON.stringify({ toleranceMm: placementToleranceMm, referenceCount: reference.size, passed, points }, null, 2));
  process.exitCode = passed === reference.size ? 0 : 1;
} catch (error) {
  console.error(error.message ?? error);
  process.exitCode = 2;
}
