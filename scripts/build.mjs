import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { build, transform } from 'esbuild';
import {
  contentSecurityPolicy, developerCreditUrl, licenseFiles, outputFile, readDeveloperLogoDataUrl, readKernelChecksums, sha256,
} from './package-html.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const kernel = new URL('../vendor/occt-iges/', import.meta.url);

try {
  await Promise.all(['occt-wasm.mjs', 'occt-wasm.wasm.gz', 'checksums.json'].map(filename => access(new URL(filename, kernel))));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  throw new Error('OCCT build files are missing. See scripts/occt-iges/README.md.', { cause: error });
}

const { loader: occtLoaderSha256, wasm: wasmSha256 } = await readKernelChecksums();

// The npm loader also supports Node and URL-loaded WASM. Disable those paths
// in this bundle, where OcctKernel receives the bytes embedded in the HTML.
const offlineOcctLoader = {
  name: 'offline-occt-loader',
  setup(builder) {
    builder.onLoad({ filter: /[\\/]occt-wasm[\\/]dist[\\/]occt-wasm\.js$/ }, async () => {
      const source = await readFile(new URL('occt-wasm.mjs', kernel), 'utf8');
      if (sha256(source) !== occtLoaderSha256) throw new Error('OCCT loader checksum mismatch');
      const nodeEnvironment = /var ENVIRONMENT_IS_NODE=[^;]+;/;
      const wasmUrl = 'new URL("occt-wasm.wasm",import.meta.url).href';
      const loaderUrl = 'var _scriptName=import.meta.url;';
      if (!nodeEnvironment.test(source) || !source.includes(wasmUrl) || !source.includes(loaderUrl)) {
        throw new Error('Unexpected OCCT loader. Review its environment and WASM URL handling.');
      }
      const browserSource = source
        .replace(nodeEnvironment, '')
        .replace(wasmUrl, '"embedded-wasm"')
        .replace(loaderUrl, 'var _scriptName="embedded-worker";');
      const result = await transform(browserSource, {
        format: 'esm',
        define: {
          ENVIRONMENT_IS_NODE: 'false',
          'globalThis.WorkerGlobalScope': 'undefined',
          'globalThis.XMLHttpRequest': 'undefined',
          XMLHttpRequest: 'rejectExternalRead',
          fetch: 'rejectExternalRead',
        },
        banner: 'function rejectExternalRead() { throw new Error("OCCT requires embedded WASM bytes"); }',
        minifySyntax: true,
      });
      return { contents: result.code, loader: 'js' };
    });
  },
};

const bundleOptions = {
  absWorkingDir: root,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
  metafile: true,
  write: false,
};

const [template, css, compressedWasm, developerLogo, app, worker] = await Promise.all([
  readFile(new URL('../src/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../src/app.css', import.meta.url), 'utf8'),
  readFile(new URL('occt-wasm.wasm.gz', kernel)),
  readDeveloperLogoDataUrl(),
  build({ ...bundleOptions, entryPoints: ['src/main.js'] }),
  build({ ...bundleOptions, format: 'iife', entryPoints: ['src/geometry-worker.js'], plugins: [offlineOcctLoader] }),
]);

const wasm = gunzipSync(compressedWasm);
if (sha256(wasm) !== wasmSha256) throw new Error('OCCT WASM checksum mismatch');

function inlineScript(bundle) {
  if (bundle.outputFiles.length !== 1 || Object.values(bundle.metafile.outputs).some(file => file.imports.length)) {
    throw new Error('Expected a self-contained JavaScript bundle');
  }
  return bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
}

const script = inlineScript(app);
const style = css.replace(/\r\n/g, '\n');
const licenses = await Promise.all(licenseFiles.map(async ([title, filename]) => {
  const source = await readFile(new URL(`../${filename}`, import.meta.url), 'utf8');
  const escaped = source.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<h3>${title}</h3><pre>${escaped}</pre>`;
}));
const replacements = {
  CSP: contentSecurityPolicy(script, style),
  SCRIPT: script,
  GEOMETRY_WORKER: inlineScript(worker),
  LICENSES: licenses.join('\n'),
  DEVELOPER_CREDIT_URL: developerCreditUrl,
  DEVELOPER_LOGO: developerLogo,
  STYLE: style,
  WASM: wasm.toString('base64'),
};
const html = template.replace(/\r\n/g, '\n')
  .replace(/\{\{(CSP|SCRIPT|GEOMETRY_WORKER|LICENSES|DEVELOPER_CREDIT_URL|DEVELOPER_LOGO|STYLE|WASM)\}\}/g, (_, key) => replacements[key]);

const outputDirectory = new URL('./', outputFile);
await mkdir(outputDirectory, { recursive: true });
const temporary = new URL(`.build-${randomUUID()}.tmp`, outputDirectory);
try {
  await writeFile(temporary, html);
  await rename(temporary, outputFile);
} finally {
  await rm(temporary, { force: true });
}
console.log(`Built ${fileURLToPath(outputFile)} (${Buffer.byteLength(html).toLocaleString('en-US')} bytes)`);
