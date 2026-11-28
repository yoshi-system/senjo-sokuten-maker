import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const input = process.argv[2];
if (!input) throw new Error('Provide the directory containing occt-wasm.js and occt-wasm.wasm');

const [loader, wasm] = await Promise.all([
  readFile(join(input, 'occt-wasm.js')),
  readFile(join(input, 'occt-wasm.wasm')),
]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const checksums = JSON.stringify({ wasm: hash(wasm), loader: hash(loader) }, null, 2);
const destination = new URL('../../vendor/occt-iges/', import.meta.url);
await mkdir(destination, { recursive: true });
await Promise.all([
  writeFile(new URL('occt-wasm.mjs', destination), loader),
  writeFile(new URL('occt-wasm.wasm.gz', destination), gzipSync(wasm, { level: 9 })),
]);
await writeFile(new URL('checksums.json', destination), checksums + '\n');
console.log(checksums);
