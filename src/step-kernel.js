import { OcctKernel } from 'occt-wasm';
import { assembleCadModel, readModelEdges } from './cad-edges.js';
import { readStepMetadata } from './step-metadata.js';
import { matchStepDirections } from './step-directions.js';

export function createStepKernel(wasm) {
  return OcctKernel.init({ wasm });
}

export function readStepModel(kernel, bytes, onStage) {
  onStage?.('metadata');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('STEPの文字コードを読み取れません。');
  }
  const metadata = readStepMetadata(text);
  const mark = kernel.checkpoint();
  try {
    onStage?.('import');
    const shape = kernel.importStep(text);
    if (kernel.isNull(shape)) throw new Error('STEPから形状を読み取れません。');
    onStage?.('edges');
    const geometry = readModelEdges(kernel, shape);
    const { faceCount, edges } = geometry;
    const boundaryCount = edges.filter(edge => edge.boundary).length;
    const requiredCurves = new Set(metadata.curves.filter(curve => curve.required).map(curve => curve.geometryId));
    if (faceCount < metadata.faceCount || boundaryCount < metadata.boundaryCount
        || edges.length - boundaryCount < requiredCurves.size) {
      throw new Error('STEPの一部の形状を読み取れません。');
    }

    onStage?.('matching');
    const extraRows = matchStepDirections(kernel, edges, metadata.curves);
    return assembleCadModel(kernel, shape, geometry, metadata, [...edges, ...extraRows]);
  } catch (error) {
    kernel.releaseSince(mark);
    throw error;
  }
}
