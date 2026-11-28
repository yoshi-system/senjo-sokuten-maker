import { createPlacementCalculator } from './placement-calculator.js';
import { findPointInterval } from './point-interval.js';
import { createPointMatcher } from './point-validation.js';
import { cadFormat } from './cad-file.js';
import { readIgesModel } from './iges-kernel.js';
import { identifyModelFile } from './project-file.js';
import { createStepKernel, readStepModel } from './step-kernel.js';

const pending = new Map();
let model;
let kernel;
let calculatePlacement;
let lines;
let matcher;
let modelFile;

self.addEventListener('message', async ({ data }) => {
  const { id, type, payload } = data;
  if (type === 'cancel') {
    pending.get(id)?.abort();
    return;
  }
  const controller = new AbortController();
  const { signal } = controller;
  pending.set(id, controller);
  const report = progress => self.postMessage({ id, progress });
  try {
    const result = await run(type, payload, signal, report);
    if (!signal.aborted) self.postMessage({ id, result });
  } catch (error) {
    if (!signal.aborted) self.postMessage({ id, error: error.message ?? String(error) });
  } finally {
    pending.delete(id);
  }
});

async function run(type, payload, signal, report) {
  switch (type) {
    case 'load': {
      const { name, bytes, wasm } = payload;
      report('initializing');
      kernel = await createStepKernel(wasm);
      const readModel = cadFormat(name) === 'IGES' ? readIgesModel : readStepModel;
      model = readModel(kernel, bytes, report);
      modelFile = { name, bytes };
      calculatePlacement = createPlacementCalculator(kernel);
      lines = new Map(model.rows.filter(line => line.direction).map(line => [line.lineNumber, line]));
      report('display');
      const { rows, schema, unit, edgeCount } = model;
      return { schema, unit, edgeCount, rows: rows.map(({ handle, range, ...row }) => row) };
    }
    case 'identity': {
      const { name, bytes } = modelFile;
      modelFile = null;
      return identifyModelFile(name, bytes);
    }
    case 'placement': {
      const { lineNumber, settings, expectedCount } = payload;
      return calculatePlacement(lines.get(lineNumber), settings, { expectedCount, signal, onProgress: report });
    }
    case 'interval': {
      const { anchors, settings, toleranceMm } = payload;
      const interval = findPointInterval(kernel, lines, anchors, toleranceMm);
      const { mode, count, pitchMm } = settings;
      if (mode === 'count' && (!Number.isSafeInteger(count) || count < 1)) {
        throw new Error('追加する点数は1以上の整数を指定してください。');
      }
      const { points } = await calculatePlacement(interval, {
        mode, count: count + 2, pitchMm, includeStart: false, includeEnd: false,
      }, { signal, onProgress: report });
      if (mode === 'count') {
        points.pop();
        points.shift();
      }
      return { lineNumber: interval.lineNumber, points };
    }
    case 'match': {
      matcher ??= createPointMatcher(kernel, model.rows);
      const matches = [];
      let sliceStart = performance.now();
      for (const position of payload.positions) {
        const match = position && matcher.match(position);
        matches.push(match && { ...match, closest: compactHit(match.closest), inRange: compactHit(match.inRange) });
        if (performance.now() - sliceStart >= 48) {
          report({ done: matches.length, total: payload.positions.length });
          await new Promise(resolve => setTimeout(resolve, 0));
          signal.throwIfAborted();
          sliceStart = performance.now();
        }
      }
      return matches;
    }
    default:
      throw new Error('CAD処理の操作を認識できません。');
  }
}

function compactHit(hit) {
  if (!hit) return null;
  const { row, distanceMm, outside } = hit;
  return { distanceMm, outside, row: { lineNumber: row.lineNumber } };
}
