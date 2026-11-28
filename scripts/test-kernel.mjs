import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { OcctKernel } from 'occt-wasm';
import createModule from '../vendor/occt-iges/occt-wasm.mjs';

export async function createTestKernel() {
  const wasm = gunzipSync(await readFile(new URL('../vendor/occt-iges/occt-wasm.wasm.gz', import.meta.url)));
  return OcctKernel.init({ wasm, createModule });
}
