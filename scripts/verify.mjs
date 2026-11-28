import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse as parseJavaScript } from 'acorn';
import { parse as parseHtml } from 'parse5';
import { contentSecurityPolicy, developerCreditUrl, outputFile, readDeveloperLogoDataUrl, readKernelChecksums, sha256 } from './package-html.mjs';

const [html, embeddedDeveloperLogo, { wasm: wasmSha256 }] = await Promise.all([
  readFile(outputFile, 'utf8'),
  readDeveloperLogoDataUrl(),
  readKernelChecksums(),
]);
const document = parseHtml(html, {
  onParseError: error => assert.fail(`Invalid HTML at line ${error.startLine}: ${error.code}`),
});
const resourceAttributes = new Set([
  'action', 'archive', 'attributionsrc', 'background', 'classid', 'codebase',
  'data', 'formaction', 'href', 'manifest', 'ping', 'poster', 'src', 'srcdoc', 'srcset',
]);
const blockedElements = new Set(['base', 'embed', 'frame', 'iframe', 'link', 'object']);
const policies = [];
const scripts = [];
const styles = [];
let developerLink;
let developerLogo;

function inspectHtml(node) {
  const attrs = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
  // The developer credit is user-initiated navigation, with a locally embedded image.
  if (node.tagName === 'a' && attrs.class === 'developer-credit-link') {
    assert(!developerLink, 'Expected only one developer link');
    assert.equal(attrs.href, developerCreditUrl);
    assert.equal(attrs.target, '_blank');
    assert.equal(attrs.rel, 'noopener noreferrer');
    developerLink = node;
  }
  if (node.tagName === 'img' && node.parentNode === developerLink) {
    assert(!developerLogo, 'Expected only one developer logo');
    assert(attrs.src === embeddedDeveloperLogo, 'Developer logo must match the embedded WebP');
    developerLogo = node;
  }
  for (const name of Object.keys(attrs)) {
    if ((node === developerLink && name === 'href') || (node === developerLogo && name === 'src')) continue;
    assert(!resourceAttributes.has(name) && !/^on/i.test(name) && name !== 'style', `Unexpected HTML attribute: ${name}`);
  }
  assert(!blockedElements.has(node.tagName), `Unexpected HTML element: ${node.tagName}`);
  if (node.tagName === 'meta' && 'http-equiv' in attrs) {
    assert.equal(attrs['http-equiv'].toLowerCase(), 'content-security-policy');
    assert.equal(node.parentNode.tagName, 'head');
    policies.push(attrs.content);
  }
  if (node.tagName === 'script') scripts.push({ attrs, source: node.childNodes[0]?.value ?? '' });
  if (node.tagName === 'style') styles.push(node.childNodes[0]?.value ?? '');
  for (const child of node.childNodes ?? []) inspectHtml(child);
  if (node.content) inspectHtml(node.content);
}

inspectHtml(document);
assert(developerLink && developerLogo, 'Expected the developer logo and link');
assert.equal(scripts.length, 3, 'Expected one inline app script, one worker source and one embedded WASM block');
const [wasmBlock, workerBlock, appBlock] = scripts;
const { attrs: wasmAttrs, source: wasmBase64 } = wasmBlock;
const { attrs: scriptAttrs, source: script } = appBlock;
assert.deepEqual(wasmAttrs, { id: 'occt-wasm', type: 'application/octet-stream' });
assert.deepEqual(workerBlock.attrs, { id: 'geometry-worker-source', type: 'text/plain' });
assert.deepEqual(scriptAttrs, { type: 'module' });
const wasm = Buffer.from(wasmBase64, 'base64');
assert.equal(wasm.toString('base64'), wasmBase64, 'Invalid WASM encoding');
assert.equal(sha256(wasm), wasmSha256, 'Embedded WASM differs from the pinned binary');

assert.equal(styles.length, 1, 'Expected one inline stylesheet');
const [style] = styles;
assert(!/@import\b|(?:url|image-set)\s*\(/i.test(style), 'Unexpected CSS resource reference');
assert.deepEqual(policies, [contentSecurityPolicy(script, style)], 'Unexpected content security policy');

const communicationApis = new Set([
  'BroadcastChannel', 'EventSource', 'RTCPeerConnection', 'SharedWorker',
  'WebSocket', 'WebTransport', 'Worker', 'XMLHttpRequest', 'fetch', 'importScripts',
  'require', 'sendBeacon', 'serviceWorker', 'webkitRTCPeerConnection',
]);
function verifyBundle(source, expectedWorkers) {
  const ast = parseJavaScript(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    onComment: (_block, comment) => assert(!/^[#@]\s*sourceMappingURL\s*=/.test(comment), 'Unexpected source map'),
  });
  let workers = 0;
  function inspect(node, parent) {
    assert(node.type !== 'ImportDeclaration' && node.type !== 'ImportExpression' && !node.source,
      'Unexpected JavaScript module reference');
    if (node.type === 'Identifier') {
      // The app can start one local dedicated worker. CSP limits its URL to an inline blob.
      if (node.name === 'Worker' && parent?.type === 'NewExpression' && parent.callee === node) workers++;
      else assert(!communicationApis.has(node.name), `Unexpected JavaScript API: ${node.name}`);
    }
    if (node.type === 'MemberExpression' && node.computed && node.property.type === 'Literal') {
      assert(!communicationApis.has(node.property.value), `Unexpected JavaScript API: ${node.property.value}`);
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (item?.type) inspect(item, node);
      } else if (child?.type) {
        inspect(child, node);
      }
    }
  }
  inspect(ast);
  assert.equal(workers, expectedWorkers, 'Unexpected worker constructor count');
}

verifyBundle(script, 1);
verifyBundle(workerBlock.source, 0);

if (process.argv.includes('--relink-probe')) {
  const { default: createModule } = await import('../vendor/occt-iges/occt-wasm.mjs');
  const module = await createModule({ wasmBinary: wasm });
  assert.equal(module._senjo_occt_relink_probe(), 0x534a4f31);
  console.log('Verified the OCCT relink probe from the WASM embedded in the HTML');
}
console.log(`Verified inline HTML, JavaScript, geometry worker, CSS and WASM (${sha256(html)})`);
