import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { developerCreditUrl, licenseFiles, outputFile } from './package-html.mjs';
import { createStepLoadFixture, loadFixtureLines } from './step-load-fixture.mjs';
import { readPointCsv } from '../src/point-csv.js';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  await context.addInitScript(() => {
    window.cspViolations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.cspViolations.push(`${event.violatedDirective}: ${event.blockedURI}`);
    });

    // Reproduce browsers that cannot read the picker-backed File inside a blob worker.
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = blob => createObjectURL(blob.type === 'text/javascript' ? new Blob([
      'File.prototype.arrayBuffer = async () => { throw new DOMException("The I/O read operation failed.", "NotReadableError"); };\n',
      blob,
    ], { type: blob.type }) : blob);

    const readAsArrayBuffer = FileReader.prototype.readAsArrayBuffer;
    FileReader.prototype.readAsArrayBuffer = function (file) {
      if (!document.getElementById('step-file').files.length) throw new Error('The picker was cleared before reading the file.');
      if (file.name === 'unreadable.step') {
        Object.defineProperty(this, 'error', { value: new DOMException('The I/O read operation failed.', 'NotReadableError') });
        queueMicrotask(() => this.dispatchEvent(new Event('error')));
        return;
      }
      readAsArrayBuffer.call(this, file);
    };
  });
  const page = await context.newPage();
  const requests = [];
  const workerUrls = new Set();
  const errors = [];
  context.on('request', request => {
    const url = request.url();
    // Edge may open its own downloads UI when a CSV or project is saved.
    if (!url.startsWith('edge://')) requests.push(url);
  });
  page.on('worker', worker => workerUrls.add(worker.url()));
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(outputFile.href);
  const input = page.getByLabel('STEP・IGESファイル');
  const status = page.getByRole('status');
  const failed = page.locator('#status[data-state="error"]');
  await page.locator('#status[data-state="ready"]').or(failed).waitFor();
  assert.equal(await status.getAttribute('data-state'), 'ready', await status.textContent());
  await checkDeveloperCredit(page);

  const fixtures = [
    ['wireframe-curves.step', 3],
    ['ap203-line.step', 1],
    ['ap214-line.step', 1],
    ['ap242-line.step', 1],
    ['inch-units.step', 1],
    ['translated-line.step', 1],
    ['mixed-solid-and-wire.step', 13],
    ['closed-circle.step', 1],
    ['multispan-bspline.step', 1],
    ['rational-multispan-bspline.step', 1],
    ['reversed-topological-wire.step', 1],
    ['reversed-trimmed-curve.step', 1],
    ['reversed-trimmed-spline.step', 1],
    ['writer-normalized-wire.step', 1],
  ];

  const list = page.locator('#model-lines');
  const preview = page.locator('#model-preview');
  const selectionCount = page.locator('#selection-count');
  const checkedRows = list.getByRole('checkbox', { checked: true });

  async function checkFixture(name, edges, targets = edges) {
    await input.setInputFiles(fileURLToPath(new URL(`../examples/step/${name}`, import.meta.url)));
    await page.locator('#status[data-state="loaded"]').or(failed).waitFor();
    const message = await status.textContent();
    assert(message.startsWith(`${name} を読み込みました。`), message);
    assert(message.includes(`測定対象 ${targets} 本（全エッジ ${edges} 本）`), message);
    assert.equal(await list.locator('tr[data-target]').count(), targets);
    assert.equal(await checkedRows.count(), 0, 'Selection must reset on a new file');
  }
  for (const [name, edges] of fixtures) {
    await checkFixture(name, edges, name === 'mixed-solid-and-wire.step' ? 1 : edges);
  }

  await checkFixture('wireframe-curves.step', 3);
  assert.deepEqual(await list.locator('td:nth-child(3)').allTextContents(), ['直線', '円弧', 'B-spline']);
  const firstLine = list.getByRole('checkbox', { name: 'LINE_1 を選択' });
  await firstLine.check();
  const goldPoint = await renderedPoint(page, [255, 204, 117]);
  assert.equal(await selectionCount.textContent(), '1 / 3 本選択');
  await firstLine.uncheck();
  await preview.click({ position: goldPoint });
  assert(await firstLine.isChecked(), 'Picking in the preview checks the matching row');
  assert.equal(await page.locator('#detail-end').textContent(), '100.000000, 0.000000, 0.000000');
  await list.getByRole('checkbox', { name: 'LINE_3 を選択' }).check();
  assert.equal(await checkedRows.count(), 2);
  await page.getByLabel('線IDの接頭辞').fill('MEASURE_');
  assert(await list.getByRole('checkbox', { name: 'MEASURE_1 を選択' }).isChecked());
  assert.equal(await page.locator('#detail-id').textContent(), 'MEASURE_3');
  await preview.click({ position: goldPoint });
  assert.equal(await checkedRows.count(), 1, 'Clicking the selected line in the preview toggles it off');
  await page.getByRole('button', { name: 'すべて選択' }).click();
  assert.equal(await checkedRows.count(), 3);
  await page.getByRole('button', { name: '選択解除' }).click();
  assert.equal(await checkedRows.count(), 0);

  const beforeRotate = await preview.evaluate(canvas => canvas.toDataURL());
  const rect = await preview.boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2 + 100, rect.y + rect.height / 2 + 30, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(before => document.getElementById('model-preview').toDataURL() !== before, beforeRotate);
  assert.equal(await checkedRows.count(), 0, 'Rotating the view does not select a line');
  await page.getByRole('button', { name: '全体表示' }).click();

  await checkFixture('inch-units.step', 1);
  assert.match(await status.textContent(), /元の単位 inch/);
  await list.getByRole('checkbox', { name: 'MEASURE_1 を選択' }).check();
  assert.equal(await page.locator('#detail-start').textContent(), '10.000000, 20.000000, 30.000000');
  assert.equal(await page.locator('#detail-end').textContent(), '35.400000, 20.000000, 30.000000');

  await checkFixture('mixed-solid-and-wire.step', 13, 1);
  assert.equal(await list.locator('input:disabled').count(), 12);
  const boundaryPoint = await renderedPoint(page, [129, 150, 165]);
  await preview.click({ position: boundaryPoint });
  assert.equal(await checkedRows.count(), 0, 'Face boundaries are not selectable');

  const mixed = await readFile(new URL('../examples/step/mixed-solid-and-wire.step', import.meta.url), 'utf8');
  await input.setInputFiles({ name: 'solid-only.step', mimeType: 'text/plain', buffer: Buffer.from(mixed.replace('(#11,#15,#345)', '(#11,#15)')) });
  await page.locator('#status[data-state="loaded"]').or(failed).waitFor();
  assert.match(await status.textContent(), /測定対象 0 本（全エッジ 12 本）/);
  assert(await page.locator('#no-lines').isVisible());
  assert.equal(await list.locator('input:disabled').count(), 12);

  await input.setInputFiles({ name: 'invalid.step', mimeType: 'text/plain', buffer: Buffer.from('invalid STEP') });
  await failed.waitFor();
  assert(await page.locator('#model-workspace').isHidden(), 'A failed read clears the previous model');
  assert.equal(await list.locator('tr').count(), 0);
  await input.setInputFiles({ name: 'invalid.IGES', mimeType: 'text/plain', buffer: Buffer.from('IGES input') });
  await failed.waitFor();
  assert.match(await failed.textContent(), /IGESを読み込めませんでした/);

  await checkLocalFileRead(page, input, failed);
  await checkLoadCancellation(page, input);
  await checkFixture('wireframe-curves.step', 3);

  await checkMeasurements(page, checkFixture);
  await checkCsvImport(page, checkFixture);
  await checkCsvEditing(page, checkFixture);
  await checkIntervalReset(page, checkFixture);
  await checkProjectFile(page, checkFixture);
  await checkIgesWorkflow(page, input, checkFixture);
  await checkLicenses(page);

  await page.setViewportSize({ width: 390, height: 844 });
  assert(await preview.isVisible());
  assert(await page.getByRole('heading', { name: '線一覧' }).isVisible());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, 'Narrow layout fits the viewport');

  assert(workerUrls.size > 0 && [...workerUrls].every(url => url.startsWith('blob:')));
  assert.deepEqual(requests.filter(url => url !== outputFile.href && !workerUrls.has(url)), [], 'Unexpected browser request');
  assert.deepEqual(await page.evaluate(() => window.cspViolations), [], 'Content security policy violation');
  assert.deepEqual(errors, [], 'Unhandled browser error');
  await checkDeveloperLink(browser);
  console.log(`Offline browser smoke test passed (${fixtures.length} STEP fixtures, large STEP cancellation and retry, CSV editing, project restore, IGES workflow, licenses and developer credit)`);
} finally {
  await browser.close();
}

async function checkDeveloperCredit(page) {
  const credit = page.locator('.developer-credit');
  const link = credit.getByRole('link', { name: 'ヨシ！システム', exact: true });
  const logo = link.getByRole('img', { name: 'ヨシ！システム', exact: true });
  assert.equal(await credit.evaluate(node => node.previousElementSibling.id), 'license-notice');
  assert.equal(await credit.locator('.developer-credit-label').textContent(), 'Developed by');
  assert.equal((await link.textContent()).trim(), '', 'Only the logo is linked');
  assert.equal(await logo.evaluate(async image => {
    await image.decode();
    return image.naturalWidth;
  }), 480, 'Developer logo is visible offline');

  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: viewport.height });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  assert((await logo.boundingBox()).width > 0);
  await page.setViewportSize(viewport);
}

async function checkDeveloperLink(browser) {
  const context = await browser.newContext();
  try {
    await context.route(developerCreditUrl, route => route.fulfill({ body: 'Developer link destination' }));
    const page = await context.newPage();
    await page.goto(outputFile.href);
    const opened = context.waitForEvent('page');
    await page.getByRole('img', { name: 'ヨシ！システム', exact: true }).click();
    const popup = await opened;
    await popup.waitForURL(developerCreditUrl);
    assert.equal(await popup.locator('body').textContent(), 'Developer link destination');
    assert.equal(page.url(), outputFile.href);
  } finally {
    await context.close();
  }
}

async function checkIgesWorkflow(page, input, checkFixture) {
  const buffer = await readFile(new URL('../examples/iges/placed-line.igs', import.meta.url));
  const status = page.getByRole('status');
  const pointRows = page.locator('#measurement-points tr');
  const prefix = page.getByLabel('線IDの接頭辞');
  const choice = page.getByRole('checkbox', { name: 'IGES_1 を選択' });

  async function openIges(name) {
    await input.setInputFiles({ name, mimeType: 'model/iges', buffer });
    await page.locator('#status:is([data-state="loaded"], [data-state="error"])').waitFor();
    assert.match(await status.textContent(), /IGES・元の単位 mm・測定対象 1 本/);
  }

  async function download(button) {
    const ready = page.waitForEvent('download');
    await page.getByRole('button', { name: button, exact: true }).click();
    return ready;
  }

  await openIges('placed-line.IGES');
  await prefix.fill('IGES_');
  await choice.check();
  await page.getByLabel('点数', { exact: true }).fill('3');
  await page.getByRole('button', { name: '測点を計算', exact: true }).click();
  await page.locator('#placement-status[data-state="done"]').waitFor();
  assert.equal(await pointRows.count(), 3);
  await renderedPoint(page, [255, 126, 166]);
  await page.getByLabel('2番目の点名', { exact: true }).fill('IGES試験点');

  const csv = await download('点CSVを保存');
  const csvBytes = await readFile(await csv.path());
  assert.deepEqual(readPointCsv(csvBytes.toString('utf8')).map(point => point.position), [
    [90, 201, 303], [90, 251, 303], [90, 301, 303],
  ]);
  await page.getByLabel('点CSVファイル').setInputFiles({ name: 'iges-points.csv', mimeType: 'text/csv', buffer: csvBytes });
  await page.locator('#csv-status[data-state="loaded"]').waitFor();
  assert.equal(await page.locator('#csv-points tr').count(), 3);

  const project = await download('作業状態を保存');
  const projectBytes = await readFile(await project.path());
  const { model } = JSON.parse(projectBytes);
  assert.deepEqual(model, {
    name: 'placed-line.IGES', size: buffer.length, sha256: createHash('sha256').update(buffer).digest('hex'),
  });
  await checkFixture('wireframe-curves.step', 3);
  await openIges('placed-line.igs');
  await page.locator('#project-status[data-state="ready"]').waitFor();
  await page.getByLabel('プロジェクトを開く').setInputFiles({
    name: project.suggestedFilename(), mimeType: 'application/json', buffer: projectBytes,
  });
  await page.locator('#project-status[data-state="restored"]').waitFor();
  assert(await choice.isChecked());
  assert.equal(await pointRows.count(), 3);
  assert.equal(await page.getByLabel('2番目の点名', { exact: true }).inputValue(), 'IGES試験点');
}

async function checkLocalFileRead(page, input, failed) {
  const step = await readFile(new URL('../examples/step/wireframe-curves.step', import.meta.url));
  await input.setInputFiles({ name: 'unreadable.step', mimeType: 'application/step', buffer: step });
  await failed.waitFor();
  assert.match(await failed.textContent(), /ファイルの内容にアクセスできません.*選び直してください/);
  assert(await page.locator('#model-workspace').isHidden());
  assert(await input.isEnabled());

  await page.evaluate(() => {
    const picker = document.getElementById('step-file');
    const selection = new DataTransfer();
    selection.items.add(new File(['unused'], 'cancel-during-read.step'));
    picker.files = selection.files;
    picker.dispatchEvent(new Event('change'));
    // Cancel in the same task, while the FileReader has not delivered its bytes.
    const cancel = document.getElementById('cancel-step');
    if (cancel.disabled) throw new Error('Cancel must be available as soon as reading starts');
    cancel.click();
  });
  await page.locator('#status[data-state="cancelled"]').waitFor();
  assert(await input.isEnabled());
  assert.equal(await input.evaluate(picker => picker.files.length), 0);
  assert(await page.locator('#download-csv').isDisabled());

  await input.setInputFiles(fileURLToPath(new URL('../examples/step/wireframe-curves.step', import.meta.url)));
  await page.locator('#status[data-state="loaded"]').waitFor();
  assert.equal(await page.locator('#model-lines tr[data-target]').count(), 3);
}

async function checkLoadCancellation(page, input) {
  const file = { name: 'large-wireframe.step', mimeType: 'application/step', buffer: await createStepLoadFixture() };
  const cancel = page.getByRole('button', { name: '読込を中止' });
  const ended = page.locator('#status[data-state="loaded"], #status[data-state="error"]');
  assert(await cancel.isVisible());
  assert(await cancel.isDisabled());
  // Watch the status change inside the page so a short import stage is not
  // missed by browser automation polling on a fast runner.
  await page.evaluate(() => {
    const status = document.getElementById('status');
    const observer = new MutationObserver(() => {
      if (status.dataset.state !== 'loading') {
        observer.disconnect();
        return;
      }
      if (!status.textContent.includes('STEP形状を解析しています')) return;
      observer.disconnect();
      const control = document.getElementById('cancel-step');
      if (control.disabled) throw new Error('Cancel must stay enabled during shape import');
      const start = performance.now();
      control.click();
      window.loadCancelMs = performance.now() - start;
    });
    observer.observe(status, { childList: true });
  });
  await input.setInputFiles(file);
  const cancelled = page.locator('#status[data-state="cancelled"]');
  const outcome = cancelled.or(ended);
  await outcome.waitFor();
  assert.equal(await outcome.getAttribute('data-state'), 'cancelled', await outcome.textContent());
  assert.match(await cancelled.textContent(), /読込を中止しました/);
  assert(await input.isEnabled());
  assert(await cancel.isVisible() && await cancel.isDisabled());
  assert(await page.locator('#model-workspace').isHidden());
  assert(await page.locator('#project-workspace').isHidden());
  assert(await page.locator('#download-csv').isDisabled());
  assert.equal(await page.locator('#model-lines tr').count(), 0);
  const cancelMs = await page.evaluate(() => Math.round(window.loadCancelMs));

  const startedAt = performance.now();
  await input.setInputFiles(file);
  await ended.waitFor();
  const summary = await ended.textContent();
  assert.equal(await ended.getAttribute('data-state'), 'loaded', summary);
  assert(summary.includes(`測定対象 ${loadFixtureLines} 本（全エッジ ${loadFixtureLines} 本）`), summary);
  const loadMs = Math.round(performance.now() - startedAt);
  assert(await cancel.isVisible() && await cancel.isDisabled());
  assert.equal(await page.locator('#model-lines tr[data-target]').count(), 100);
  assert.equal(await page.locator('#line-range').textContent(), `1–100 / ${loadFixtureLines}`);
  assert.equal(await page.locator('#model-lines input:checked').count(), 0);
  await page.locator('#model-lines input').first().check();
  await page.locator('#line-pager').getByRole('button', { name: '次へ' }).click();
  assert.equal(await page.locator('#line-range').textContent(), `101–200 / ${loadFixtureLines}`);
  assert.equal(await page.locator('#model-lines input:checked').count(), 0);
  assert.equal(await page.locator('#selection-count').textContent(), `1 / ${loadFixtureLines} 本選択`);
  await page.locator('#line-pager').getByRole('button', { name: '前へ' }).click();
  assert(await page.locator('#model-lines input').first().isChecked());
  await page.locator('#point-count').fill('1000');
  const calculatingAt = performance.now();
  await page.getByRole('button', { name: '測点を計算' }).click();
  await page.locator('#placement-status[data-state="done"]').waitFor();
  assert.equal(await page.locator('#point-total').textContent(), '1000 点');
  const pointMs = Math.round(performance.now() - calculatingAt);
  console.log(`Large STEP (${file.buffer.byteLength} bytes, ${loadFixtureLines} edges): in-page cancel ${cancelMs} ms, retry ${loadMs} ms, 1000 points ${pointMs} ms`);
}

async function checkProjectFile(page, checkFixture) {
  await checkFixture('wireframe-curves.step', 3);
  await page.locator('#project-status[data-state="ready"]').waitFor();
  const prefix = page.getByLabel('線IDの接頭辞');
  const status = page.locator('#project-status');
  const choice = id => page.getByRole('checkbox', { name: `${id} を選択` });
  const settings = page.getByLabel('設定する線');
  const pointCount = page.locator('#point-count');
  const projectInput = page.getByLabel('プロジェクトを開く');
  const pointNames = () => page.locator('#measurement-points input').evaluateAll(inputs => inputs.map(input => input.value));
  await prefix.fill('保存_');
  await choice('保存_1').check();
  await choice('保存_2').check();
  await settings.selectOption('1');
  await pointCount.fill('3');
  await settings.selectOption('2');
  await page.getByLabel('配置方式', { exact: true }).selectOption('pitch');
  await page.getByLabel('ピッチ (mm)', { exact: true }).fill('7');
  await page.getByLabel('始点を含める').uncheck();
  await page.getByLabel('終点を含める').uncheck();
  await page.getByRole('button', { name: '測点を計算' }).click();
  await page.locator('#placement-status[data-state="done"]').waitFor();
  await page.getByLabel('2番目の点名', { exact: true }).fill('計測基準');
  await page.getByLabel('4番目の点名', { exact: true }).fill('円弧上の点');
  await choice('保存_2').uncheck();
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: '作業状態を保存' }).click();
  const downloaded = await ready;
  const filename = 'wireframe-curves.senjo-project.json';
  assert.equal(downloaded.suggestedFilename(), filename);
  const json = await readFile(await downloaded.path());
  const payload = JSON.parse(json);
  const step = await readFile(new URL('../examples/step/wireframe-curves.step', import.meta.url));
  assert.deepEqual(payload.model, {
    name: 'wireframe-curves.step', size: step.length, sha256: createHash('sha256').update(step).digest('hex'),
  });
  assert.deepEqual(payload.lines.map(line => [line.id, line.selected]), [['保存_1', true], ['保存_2', false]]);
  assert.equal(payload.lines[1].pointNames[0].name, '円弧上の点');

  await page.getByLabel('STEP・IGESファイル', { exact: true }).setInputFiles({ name: 'renamed.step', mimeType: 'application/step', buffer: step });
  await page.locator('#project-status[data-state="ready"]').waitFor();
  assert.equal(await page.locator('#measurement-points tr').count(), 0);
  await prefix.fill('NEW_');
  await page.getByLabel('点CSVファイル').setInputFiles({ name: 'existing-points.csv', mimeType: 'text/csv', buffer: Buffer.from('point_name,X,Y,Z\nCSV点,3,0,0') });
  await page.locator('#csv-status[data-state="loaded"]').waitFor();
  await projectInput.setInputFiles({ name: filename, mimeType: 'application/json', buffer: json });
  await page.locator('#project-status[data-state="restored"]').waitFor();
  assert.equal(await prefix.inputValue(), '保存_');
  assert(await choice('保存_1').isChecked());
  assert(!(await choice('保存_2').isChecked()));
  assert.deepEqual(await pointNames(), ['P0001', '計測基準', 'P0003']);
  await renderedPoint(page, [255, 126, 166]);
  assert.equal(await pointCount.inputValue(), '3');
  assert.equal(await page.getByLabel('CSV 2行目の点名').inputValue(), 'CSV点');
  assert.equal(await page.locator('#csv-points td:nth-child(6)').textContent(), '保存_1');
  await choice('保存_2').check();
  await settings.selectOption('2');
  assert.equal(await page.getByLabel('配置方式', { exact: true }).inputValue(), 'pitch');
  assert.equal(await page.getByLabel('ピッチ (mm)', { exact: true }).inputValue(), '7');
  assert.deepEqual(await pointNames(), ['P0001', '計測基準', 'P0003', '円弧上の点', 'P0005']);

  const partial = JSON.parse(json);
  partial.lines[1].end[0] += 1;
  await projectInput.setInputFiles({ name: 'partial.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(partial)) });
  await page.locator('#project-status[data-state="partial"]').waitFor();
  assert.match(await page.locator('#project-warnings').textContent(), /保存_2.*形状が一致/);
  assert.deepEqual(await pointNames(), ['P0001', '計測基準', 'P0003']);
  assert(!(await choice('保存_2').isChecked()));

  const different = Buffer.from(step.toString().replace('wireframe curves', 'wireframe CurveS'));
  assert.equal(different.length, step.length);
  assert.notDeepEqual(different, step);
  await page.getByLabel('STEP・IGESファイル', { exact: true }).setInputFiles({ name: payload.model.name, mimeType: 'application/step', buffer: different });
  await page.locator('#project-status[data-state="ready"]').waitFor();
  await prefix.fill('現行_');
  await choice('現行_3').check();
  await projectInput.setInputFiles({ name: filename, mimeType: 'application/json', buffer: json });
  await page.locator('#project-status[data-state="error"]').waitFor();
  assert.match(await status.textContent(), /元モデル wireframe-curves.step と一致しません/);
  assert.equal(await prefix.inputValue(), '現行_');
  assert(await choice('現行_3').isChecked());
  assert.equal(await page.locator('#measurement-points tr').count(), 0);
}

async function checkCsvImport(page, checkFixture) {
  await checkFixture('wireframe-curves.step', 3);
  const input = page.getByLabel('点CSVファイル');
  const status = page.locator('#csv-status');
  const rows = page.locator('#csv-points tr');
  const tolerance = page.getByLabel('線上判定の許容値 (mm)');
  const save = page.getByRole('button', { name: '有効点をCSVに保存' });
  assert.equal(await tolerance.inputValue(), '0.001');
  assert(await save.isDisabled());

  const csv = [
    'record_type,line_id,point_name,X,Y,Z,start_remainder_mm,end_remainder_mm',
    'POINT,REMOTE_99,線上,30.000000000,0,0,500,900',
    'POINT,REMOTE_99,円弧,120,10,0,500,900',
    'POINT,REMOTE_99,許容値内,40,0.000500000,0,500,900',
    'POINT,REMOTE_99,超過,50,0.002345678,0,,',
    'POINT,REMOTE_99,範囲外,-0.0005,0,0,,',
    'POINT,REMOTE_99,不正,N/A,20,0,,',
    'LINE_SUMMARY,REMOTE_99,,,,,500,900',
  ].join('\r\n');
  await input.setInputFiles({ name: 'mixed-points.csv', mimeType: 'text/csv', buffer: Buffer.from('\ufeff' + csv) });
  await page.locator('#csv-status[data-state="loaded"]').waitFor();
  assert.equal(await rows.count(), 6);
  assert.equal(await page.locator('#csv-points tr[data-invalid-point]').count(), 3);
  assert.match(await status.textContent(), /有効 3 点、無効 3 点/);
  assert.deepEqual(await rows.locator('.csv-assessment').allTextContents(), ['線上', '線上', '許容値内', '許容値超過', '線端の範囲外', '不正行。XYZに有限の数値を指定してください。']);
  assert.deepEqual(await rows.locator('td:nth-child(6)').allTextContents(), ['LINE_1', 'LINE_2', 'LINE_1', 'LINE_1', 'LINE_1', '—']);
  assert.equal(await rows.nth(3).locator('td:nth-child(4)').textContent(), '0.002345678');
  assert.equal(await rows.nth(5).locator('td:nth-child(3)').textContent(), 'N/A');
  assert.equal(await page.locator('#measurement-points tr').count(), 0);
  assert.equal(await page.locator('#model-lines').getByRole('checkbox', { checked: true }).count(), 0);

  await tolerance.fill('-1');
  assert(await save.isDisabled());
  assert.match(await status.textContent(), /許容値は0以上/);
  await tolerance.fill('0.003');
  assert.equal(await page.locator('#csv-points tr[data-invalid-point]').count(), 2);
  assert.equal(await rows.nth(3).locator('td:nth-child(4)').textContent(), '0.002345678');
  await tolerance.fill('0.001');
  await page.getByLabel('有効点CSVにBOMを付ける').uncheck();
  const ready = page.waitForEvent('download');
  await save.click();
  const file = await ready;
  assert.equal(file.suggestedFilename(), 'wireframe-curves-valid-points.csv');
  const exported = await readFile(await file.path(), 'utf8');
  assert.deepEqual(exported.trimEnd().split('\r\n').slice(1), [
    'POINT,LINE_1,線上,30.000000,0.000000,0.000000,,',
    'POINT,LINE_2,円弧,120.000000,10.000000,0.000000,,',
    'POINT,LINE_1,許容値内,40.000000,0.000500,0.000000,,',
  ]);

  await input.setInputFiles({ name: 'wrong-header.csv', mimeType: 'text/csv', buffer: Buffer.from('X,Y,Z\n1,2,3') });
  await page.locator('#csv-status[data-state="error"]').waitFor();
  assert.equal(await rows.count(), 6);
  assert.match(await status.textContent(), /表示中のCSVは mixed-points.csv/);
  await checkFixture('closed-circle.step', 1);
  assert.equal(await rows.count(), 0);
  assert(await save.isDisabled());
}

async function checkCsvEditing(page, checkFixture) {
  const status = page.locator('#csv-status');
  const done = page.locator('#csv-status[data-state="loaded"]');
  const rows = page.locator('#csv-points tr');
  const importPoints = async (csv) => {
    await page.locator('#import-csv').setInputFiles({ name: 'point-editing.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await done.waitFor();
  };
  await checkFixture('translated-line.step', 1);
  await importPoints(await readFile(new URL('../examples/csv/point-editing.csv', import.meta.url), 'utf8'));
  assert.match(await status.textContent(), /有効 2 点、無効 2 点/);
  await renderedPoint(page, [255, 82, 79]);
  await page.getByRole('button', { name: 'CSV 5行目の位置を表示' }).click();
  await page.waitForFunction(() => {
    const canvas = document.getElementById('model-preview');
    const [r, g, b, a] = canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
    return r === 255 && g === 82 && b === 79 && a === 255;
  });
  await page.getByRole('button', { name: 'CSV 5行目の削除' }).click();
  assert.match(await status.textContent(), /有効 2 点、無効 1 点/);

  const lock = page.getByLabel('異常点の座標をロック');
  const x = page.getByLabel('CSV 4行目のX座標');
  const apply = page.getByRole('button', { name: 'CSV 4行目の座標を反映' });
  assert(await lock.isChecked());
  assert(await x.isHidden());
  await lock.uncheck();
  await x.fill('1e999');
  await apply.click();
  assert.match(await status.textContent(), /XYZに有限の数値/);
  assert.equal(await rows.locator('td:nth-child(3) span').nth(2).textContent(), '130');
  await x.fill('30');
  await page.getByLabel('CSV 4行目のY座標').fill('20');
  await apply.click();
  await done.waitFor();
  assert.match(await status.textContent(), /有効 3 点、無効 0 点/);
  assert(await x.isHidden());
  await lock.check();

  await page.getByRole('checkbox', { name: 'LINE_1 を選択' }).check();
  await page.locator('#point-count').fill('3');
  await page.getByRole('button', { name: '測点を計算' }).click();
  await page.locator('#placement-status[data-state="done"]').waitFor();
  const append = page.getByRole('button', { name: '計算した測点を追加' });
  await append.click();
  assert(await append.isDisabled(), 'The same calculation batch can be appended once');
  assert.equal(await rows.count(), 6);

  const first = page.getByLabel('1点目', { exact: true });
  const second = page.getByLabel('2点目', { exact: true });
  const place = page.getByRole('button', { name: '2点間に配置' });
  await first.selectOption({ label: 'Left · LINE_1 · CSV 2行' });
  await second.selectOption({ label: 'Right · LINE_1 · CSV 3行' });
  await page.getByLabel('追加する点数').fill('2');
  await place.click();
  await done.waitFor();
  assert.equal(await rows.count(), 8);
  assert.deepEqual(await rows.locator('td:nth-child(3) span').allTextContents(), ['10', '110', '30', '10.000000', '60.000000', '110.000000', '43.333333', '76.666667']);
  const ready = page.waitForEvent('download');
  await page.getByRole('button', { name: '統合CSVを保存' }).click();
  const file = await ready;
  assert.equal(file.suggestedFilename(), 'translated-line-merged-points.csv');
  const exported = await readFile(await file.path(), 'utf8');
  assert.equal(exported.match(/^POINT,/gm)?.length, 8);
  assert(exported.includes('POINT,LINE_1,Repair,30.000000,20.000000,30.000000,,'));
  assert(exported.includes('POINT,LINE_1,P0004,43.333333,20.000000,30.000000,,'));
  assert(!exported.includes('Delete'));

  const calculatedOptions = first.locator('option').filter({ hasText: '· 計算' });
  await first.selectOption(await calculatedOptions.nth(0).getAttribute('value'));
  await second.selectOption(await calculatedOptions.nth(1).getAttribute('value'));
  await page.getByLabel('追加する点数').fill('1');
  await place.click();
  await done.waitFor();
  assert.equal(await rows.last().locator('td:nth-child(3) span').textContent(), '35.000000');

  await checkFixture('wireframe-curves.step', 3);
  await importPoints('point_name,X,Y,Z\nArcLeft,130,0,0\nArcRight,120,10,0\nStraight,30,0,0');
  await first.selectOption({ label: 'ArcLeft · LINE_2 · CSV 2行' });
  await second.selectOption({ label: 'Straight · LINE_1 · CSV 4行' });
  await place.click();
  await page.locator('#csv-status[data-state="error"]').waitFor();
  assert.match(await status.textContent(), /同じ測定線/);
  assert.equal(await rows.count(), 3);
  await second.selectOption({ label: 'ArcRight · LINE_2 · CSV 3行' });
  await page.getByLabel('追加する点数').fill('1');
  await place.click();
  await done.waitFor();
  assert.deepEqual(await rows.last().locator('td:nth-child(n+3):nth-child(-n+5) span').allTextContents(), ['127.071068', '7.071068', '0.000000']);
  await page.getByLabel('区間の配置方式').selectOption('pitch');
  await page.getByLabel('区間ピッチ (mm)').fill('5');
  await place.click();
  await done.waitFor();
  assert.equal(await rows.count(), 7);
  assert.deepEqual(await rows.last().locator('td:nth-child(n+3):nth-child(-n+5) span').allTextContents(), ['120.707372', '9.974950', '0.000000']);
}

async function checkIntervalReset(page, checkFixture) {
  const mode = page.getByLabel('区間の配置方式');
  const count = page.getByLabel('追加する点数');
  const pitch = page.getByLabel('区間ピッチ (mm)');
  const start = page.getByLabel('1点目', { exact: true });
  const end = page.getByLabel('2点目', { exact: true });
  for (const [name, edges] of [['wireframe-curves.step', 3], ['translated-line.step', 1]]) {
    await checkFixture('wireframe-curves.step', 3);
    await page.getByLabel('点CSVファイル').setInputFiles({
      name: 'interval-reset.csv', mimeType: 'text/csv', buffer: Buffer.from('point_name,X,Y,Z\nLeft,10,0,0\nRight,50,0,0'),
    });
    await page.locator('#csv-status[data-state="loaded"]').waitFor();
    await start.selectOption({ label: 'Left · LINE_1 · CSV 2行' });
    await end.selectOption({ label: 'Right · LINE_1 · CSV 3行' });
    await count.fill('2');
    await mode.selectOption('pitch');
    await pitch.fill('7.5');
    await checkFixture(name, edges);
    assert.equal(await start.inputValue(), '');
    assert.equal(await end.inputValue(), '');
    assert.equal(await mode.inputValue(), 'count');
    assert.equal(await count.inputValue(), '1');
    assert.equal(await pitch.inputValue(), '10');
    assert(await count.isVisible() && await pitch.isHidden());
    assert(await page.getByRole('button', { name: '2点間に配置' }).isDisabled());
  }
}

async function checkLicenses(page) {
  const notice = page.locator('#license-notice');
  const text = notice.locator('pre');
  assert(await text.first().isHidden());
  const summary = notice.locator('summary');
  assert.match(await summary.textContent(), /Open CASCADE Technology.*LGPL 2\.1/);
  await summary.click();
  assert(await text.first().isVisible());
  assert.match(await notice.textContent(), /Copyright \(c\) 1999-2026 by OPEN CASCADE S\.A\.S\./);
  assert.equal(await text.count(), licenseFiles.length);
  for (const [index, [, filename]] of licenseFiles.entries()) {
    const source = await readFile(new URL(`../${filename}`, import.meta.url), 'utf8');
    assert.equal((await text.nth(index).textContent()).trim(), source.replace(/\r\n/g, '\n').trim());
  }
  await notice.locator('summary').click();
}

async function checkMeasurements(page, checkFixture) {
  await page.getByLabel('線IDの接頭辞').fill('LINE_');
  const settingsLine = page.getByLabel('設定する線');
  const mode = page.getByLabel('配置方式', { exact: true });
  const pointCount = page.locator('#point-count');
  const pitch = page.getByLabel('ピッチ (mm)', { exact: true });
  const start = page.getByLabel('始点を含める');
  const end = page.getByLabel('終点を含める');
  const pointRows = page.locator('#measurement-points tr');
  const lineSummary = page.locator('#placement-results tr');
  const placementStatus = page.locator('#placement-status');
  const exportButton = page.getByRole('button', { name: '点CSVを保存' });
  const bom = page.getByLabel('UTF-8 BOM付き');
  const readDownload = async name => {
    const ready = page.waitForEvent('download');
    await exportButton.click();
    const downloaded = await ready;
    assert.equal(downloaded.suggestedFilename(), name);
    return readFile(await downloaded.path(), 'utf8');
  };
  const names = () => pointRows.locator('input').evaluateAll(inputs => inputs.map(input => input.value));
  const choice = id => page.getByRole('checkbox', { name: `${id} を選択` });
  const run = async (expected, error = false) => {
    await page.getByRole('button', { name: '測点を計算' }).click();
    await page.locator(`#placement-status[data-state="${error ? 'error' : 'done'}"]`).waitFor();
    assert.equal(await page.locator('#point-total').textContent(), `${expected} 点`);
  };

  assert(await page.getByRole('button', { name: '測点を計算' }).isDisabled());
  assert(await exportButton.isDisabled());
  assert(await bom.isChecked());
  await choice('LINE_1').check();
  await choice('LINE_2').check();
  await settingsLine.selectOption('1');
  await pointCount.fill('5');
  await settingsLine.selectOption('2');
  await mode.selectOption('pitch');
  await pitch.fill('7');
  await start.uncheck();
  await end.uncheck();
  await run(7);
  assert.deepEqual(await names(), ['P0001', 'P0002', 'P0003', 'P0004', 'P0005', 'P0006', 'P0007']);
  assert.deepEqual(await lineSummary.nth(0).locator('td').allTextContents(), ['LINE_1', '5', '0.000000', '0.000000']);
  assert.deepEqual(await lineSummary.nth(1).locator('td').allTextContents(), ['LINE_2', '2', '7.000000', '1.707963']);
  assert.deepEqual(await pointRows.nth(1).locator('td:nth-child(n+3)').allTextContents(), ['25.000000', '0.000000', '0.000000']);
  assert.equal(await pointRows.nth(1).locator('input').count(), 1);

  const duplicate = page.locator('#duplicate-warning');
  await page.getByLabel('1番目の点名', { exact: true }).fill('基準点');
  await page.getByLabel('2番目の点名', { exact: true }).fill('基準点');
  assert(await duplicate.isVisible());
  assert.equal(await pointRows.locator('input[aria-invalid="true"]').count(), 2);
  await page.getByLabel('2番目の点名', { exact: true }).fill('P0002');
  assert(await duplicate.isHidden());
  await page.getByLabel('1番目の点名', { exact: true }).fill('=HYPERLINK("https://example.invalid")');
  assert(await duplicate.isVisible());
  assert.equal(await duplicate.textContent(), '1 件の点名はExcelなどで式や数値として扱われる可能性があります。');
  assert.equal(await pointRows.locator('input[data-spreadsheet-formula-risk="true"]').count(), 1);
  assert.equal(await pointRows.locator('input[aria-invalid="true"]').count(), 0);
  await page.getByLabel('1番目の点名', { exact: true }).fill('基準, "A"');
  const csv = await readDownload('wireframe-curves-points.csv');
  assert(csv.startsWith('\ufeffrecord_type,line_id,point_name,X,Y,Z,start_remainder_mm,end_remainder_mm\r\n'));
  assert(csv.includes('POINT,LINE_1,"基準, ""A""",0.000000,0.000000,0.000000,0.000000,0.000000'));
  assert(csv.includes('POINT,LINE_2,P0007,121.699671,9.854497,0.000000,7.000000,1.707963'));
  await page.getByLabel('1番目の点名', { exact: true }).fill('基準点');

  await settingsLine.selectOption('1');
  assert.equal(await pointCount.inputValue(), '5');
  await pointCount.fill('3');
  assert.equal(await pointRows.count(), 2, 'Changing settings invalidates only that line');
  await run(5);
  assert.deepEqual(await names(), ['基準点', 'P0003', 'P0005', 'P0006', 'P0007']);
  await run(5);
  await choice('LINE_1').uncheck();
  assert.deepEqual(await names(), ['P0006', 'P0007']);
  await choice('LINE_1').check();
  assert.deepEqual(await names(), ['基準点', 'P0003', 'P0005', 'P0006', 'P0007']);
  await settingsLine.selectOption('1');
  await pointCount.fill('0');
  await run(2, true);
  assert.match(await lineSummary.nth(0).textContent(), /点数は2以上/);

  await checkFixture('translated-line.step', 1);
  assert.equal(await pointRows.count(), 0);
  await waitForLineMarker(page, { visible: false });
  await choice('LINE_1').check();
  await pointCount.fill('3');
  await run(3);
  await waitForLineMarker(page);
  await waitForLineMarker(page, { position: -1 });
  await page.getByRole('button', { name: '拡大', exact: true }).click();
  await waitForLineMarker(page, { position: -1, zoom: 1.25 });

  const preview = page.locator('#model-preview');
  await preview.scrollIntoViewIfNeeded();
  const rect = await preview.boundingBox();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 20);
  await page.mouse.up();
  await waitForLineMarker(page, { position: -1, zoom: 1.25, dragX: 80, dragY: 20 });
  await page.getByRole('button', { name: '全体表示' }).click();
  await waitForLineMarker(page, { position: -1 });
  await choice('LINE_1').uncheck();
  await waitForLineMarker(page, { visible: false });
  await choice('LINE_1').check();
  await waitForLineMarker(page);
  await pointCount.fill('2');
  await waitForLineMarker(page, { position: -1, visible: false });
  await run(2);
  await waitForLineMarker(page, { position: -1 });
  await waitForLineMarker(page, { visible: false });
  await mode.selectOption('pitch');
  await pitch.fill('200');
  await start.uncheck();
  await end.uncheck();
  await run(0);
  assert.deepEqual(await lineSummary.nth(0).locator('td').allTextContents(), ['LINE_1', '0', '0.000000', '100.000000']);
  await bom.uncheck();
  const emptyCsv = await readDownload('translated-line-points.csv');
  assert(emptyCsv.startsWith('record_type,line_id,point_name,X,Y,Z,'));
  assert(emptyCsv.includes('LINE_SUMMARY,LINE_1,,,,,0.000000,100.000000\r\n'));

  await checkFixture('closed-circle.step', 1);
  await choice('LINE_1').check();
  await mode.selectOption('pitch');
  await pitch.fill(String(5 * Math.PI));
  await run(4);
  assert.deepEqual(await names(), ['P0001', 'P0002', 'P0003', 'P0004']);
  assert.deepEqual(await pointRows.locator('td:nth-child(3)').allTextContents(), ['10.000000', '0.000000', '-10.000000', '0.000000']);
  await start.uncheck();
  await run(4);
  assert.deepEqual(await names(), ['P0002', 'P0003', 'P0004', 'P0001'], 'The seam keeps its point name');

  await checkFixture('rational-multispan-bspline.step', 1);
  await choice('LINE_1').check();
  await pointCount.fill('1000000');
  await page.getByRole('button', { name: '測点を計算' }).click();
  await page.waitForFunction(() => document.getElementById('placement-status').textContent.includes('/ 1000000 点'));
  await page.getByRole('button', { name: '計算を中止' }).click();
  assert.match(await placementStatus.textContent(), /計算を中止/);
  assert.equal(await pointRows.count(), 0);
  await pointCount.fill('101');
  await run(101);
  assert.equal(await pointRows.count(), 100);
  await page.getByRole('button', { name: '次へ' }).click();
  assert.deepEqual(await names(), ['P0101']);
  await page.getByLabel('101番目の点名', { exact: true }).fill('P0001');
  assert(await duplicate.isVisible());
  await page.getByRole('button', { name: '前へ' }).click();
  assert.equal(await page.getByLabel('1番目の点名', { exact: true }).getAttribute('aria-invalid'), 'true');
}

// The translated fixture is a single 100 mm segment along X with its midpoint at the view center.
async function waitForLineMarker(page, { position = 0, zoom = 1, dragX = 0, dragY = 0, visible = true } = {}) {
  await page.waitForFunction(({ position, zoom, dragX, dragY, visible }) => {
    const canvas = document.getElementById('model-preview');
    const { width, height } = canvas;
    if (!width || !height) return false;
    const yaw = Math.PI / 6 + dragX * 0.009;
    const pitch = Math.PI / 5 + dragY * 0.009;
    const distance = Math.min(width, height) * 0.43 * zoom * position;
    const x = Math.floor(width / 2 + distance * Math.cos(yaw));
    const y = Math.floor(height / 2 + distance * Math.sin(yaw) * Math.sin(pitch));
    const [red, green, blue, alpha] = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
    return (red === 255 && green === 126 && blue === 166 && alpha === 255) === visible;
  }, { position, zoom, dragX, dragY, visible }, { timeout: 5000 });
}

async function renderedPoint(page, rgb) {
  const result = await page.waitForFunction(([red, green, blue]) => {
    const canvas = document.getElementById('model-preview');
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    const matches = [];
    for (let offset = 0; offset < pixels.length; offset += 4) {
      if (pixels[offset] === red && pixels[offset + 1] === green && pixels[offset + 2] === blue && pixels[offset + 3] > 230) {
        matches.push(offset / 4);
      }
    }
    if (!matches.length) return null;
    const center = matches[Math.floor(matches.length / 2)];
    return {
      x: (center % width) * canvas.clientWidth / width,
      y: Math.floor(center / width) * canvas.clientHeight / height,
    };
  }, rgb);
  return result.jsonValue();
}
