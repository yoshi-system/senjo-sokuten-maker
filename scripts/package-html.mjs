import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import kernelChecksums from '../vendor/occt-iges/checksums.json' with { type: 'json' };

export const outputFile = new URL('../dist/senjo-sokuten-maker.html', import.meta.url);
export const wasmSha256 = kernelChecksums.wasm;
export const occtLoaderSha256 = kernelChecksums.loader;
export const developerCreditUrl = 'https://childsdaysmemory.com/yoshisystem';

export const licenseFiles = [
  ['線上測点メーカー 自作部分／MIT', 'LICENSE'],
  ['occt-wasm JavaScript ラッパー／MIT', 'licenses/occt-wasm-MIT.txt'],
  ['Open CASCADE Technology／GNU LGPL 2.1', 'licenses/LICENSE_LGPL_21.txt'],
  ['Open CASCADE 例外文', 'licenses/OCCT_LGPL_EXCEPTION.txt'],
  ['RapidJSON', 'licenses/RapidJSON.txt'],
  ['Emscripten', 'licenses/Emscripten.txt'],
  ['musl', 'licenses/musl.txt'],
  ['LLVM libc++', 'licenses/libcxx.txt'],
  ['LLVM libc++abi', 'licenses/libcxxabi.txt'],
  ['LLVM libunwind', 'licenses/libunwind.txt'],
  ['LLVM compiler-rt', 'licenses/compiler-rt.txt'],
  ['LLVM libc', 'licenses/llvm-libc.txt'],
  ['mimalloc', 'licenses/mimalloc.txt'],
];

export async function readDeveloperLogoDataUrl() {
  const logo = await readFile(new URL('../assets/yoshisystem-logo.webp', import.meta.url));
  return `data:image/webp;base64,${logo.toString('base64')}`;
}

export function sha256(data, encoding = 'hex') {
  return createHash('sha256').update(data).digest(encoding);
}

export function contentSecurityPolicy(script, style) {
  return [
    "default-src 'none'",
    "base-uri 'none'",
    "connect-src 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "img-src data:",
    "worker-src blob:",
    // OCCT 5.18.3's Embind glue constructs JavaScript invokers at runtime.
    `script-src 'sha256-${sha256(script, 'base64')}' 'unsafe-eval'`,
    `style-src 'sha256-${sha256(style, 'base64')}'`,
  ].join('; ');
}
