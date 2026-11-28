import { assembleCadModel, readModelEdges } from './cad-edges.js';

const unitNames = new Map([
  [1, 'inch'], [2, 'mm'], [4, 'ft'], [5, 'mi'], [6, 'm'], [7, 'km'],
  [8, 'mil'], [9, 'µm'], [10, 'cm'], [11, 'µin'],
]);
const supportedCurves = new Set(['line', 'circle', 'bspline']);

export function readIgesModel(kernel, bytes, onStage) {
  const mark = kernel.checkpoint();
  try {
    const fs = kernel.getRawModule().FS;
    const path = '/senjo-import.igs';
    onStage?.('import');
    fs.writeFile(path, new Uint8Array(bytes));
    let imported;
    try {
      imported = kernel.getRawKernel().importIgesFile(path);
    } finally {
      fs.unlink(path);
    }
    const { shape, unitFlag } = imported;
    const label = unitNames.get(unitFlag);
    if (!label) throw new Error('IGESの単位を確認できません。');

    onStage?.('edges');
    const geometry = readModelEdges(kernel, shape, 'IGESから始点・終点の向きを確定できません。');

    onStage?.('matching');
    for (const edge of geometry.edges) {
      if (edge.boundary || !edge.range || !edge.lengthMm || !edge.points) continue;
      if (!supportedCurves.has(edge.kind)) {
        edge.reason = 'このIGES曲線の点配置に対応していません。';
        continue;
      }
      const orientation = kernel.shapeOrientation(edge.handle);
      if (orientation !== 'forward' && orientation !== 'reversed') continue;
      const { first, last, firstPoint, lastPoint } = edge.range;
      edge.direction = orientation === 'forward'
        ? { start: firstPoint, end: lastPoint, startParameter: first, endParameter: last }
        : { start: lastPoint, end: firstPoint, startParameter: last, endParameter: first };
      edge.reason = '';
    }
    return assembleCadModel(kernel, shape, geometry, { schema: 'IGES', unit: { label } });
  } catch (error) {
    kernel.releaseSince(mark);
    throw error;
  }
}
