import { createHash } from 'node:crypto';
import kernelChecksums from '../vendor/occt-iges/checksums.json' with { type: 'json' };

export const outputFile = new URL('../dist/senjo-sokuten-maker.html', import.meta.url);
export const wasmSha256 = kernelChecksums.wasm;
export const occtLoaderSha256 = kernelChecksums.loader;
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
    "worker-src blob:",
    // OCCT 5.18.3's Embind glue constructs JavaScript invokers at runtime.
    `script-src 'sha256-${sha256(script, 'base64')}' 'unsafe-eval'`,
    `style-src 'sha256-${sha256(style, 'base64')}'`,
  ].join('; ');
}
