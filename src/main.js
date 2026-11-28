import { createLineWorkspace } from './line-workspace.js';
import { createCsvWorkspace } from './csv-workspace.js';
import { createGeometryWorker } from './geometry-client.js';
import { createMeasurementProject } from './measurement-project.js';
import { createMeasurementWorkspace } from './measurement-workspace.js';
import { createProjectWorkspace } from './project-workspace.js';
import { cadFormat } from './cad-file.js';

const fileInput = document.getElementById('step-file');
const status = document.getElementById('status');
const loadingControls = document.getElementById('step-loading');
const cancelLoad = document.getElementById('cancel-step');
const stages = {
  initializing: 'CADカーネルを初期化しています',
  metadata: 'STEP形式・単位・配置を確認しています',
  edges: '形状からエッジを抽出しています',
  matching: '測定対象と線の向きを確認しています',
  display: '3Dプレビューと線一覧を準備しています',
};

function showStatus(state, text) {
  const loading = state === 'loading';
  status.dataset.state = state;
  status.textContent = text;
  loadingControls.hidden = !loading;
  cancelLoad.disabled = !loading;
  fileInput.disabled = loading || state === 'unavailable';
  if (!loading) fileInput.value = '';
}

function readModelBytes(reader, file) {
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(
      'ファイルの内容にアクセスできません。読み取れるローカルフォルダーにコピーして選び直してください。',
      { cause: reader.error },
    ));
    reader.onabort = () => reject(new DOMException('ファイルの読込を中止しました。', 'AbortError'));
    reader.readAsArrayBuffer(file);
  });
}

function start() {
  const wasmElement = document.getElementById('occt-wasm');
  const wasm = Uint8Array.fromBase64(wasmElement.textContent).buffer;
  wasmElement.remove();
  const workerSource = document.getElementById('geometry-worker-source');
  const source = workerSource.textContent;
  workerSource.remove();
  const csv = createCsvWorkspace(document.getElementById('csv-workspace'), {
    getCalculatedLines: () => measurements.calculatedLines(),
    onPointsChange: (points, fit) => workspace.setCsvPoints(points, fit),
    onFocusPoint: position => workspace.focusPoint(position),
  });
  const workspace = createLineWorkspace(document.getElementById('model-workspace'), (lines, active, lineId) => {
    measurements.setSelection(lines, active, lineId);
    csv.setLineId(lineId);
  });
  const measurements = createMeasurementWorkspace(document.getElementById('measurement-workspace'), positions => {
    workspace.setMeasurementPoints(positions);
    csv.updateCalculated();
  });
  let project = null;
  let current = null;
  const projectFiles = createProjectWorkspace(document.getElementById('project-workspace'), {
    capture: () => ({ ...workspace.selectionState(), project }),
    apply(restored, filename) {
      project = restored.project;
      measurements.setProject(project, filename);
      workspace.restoreSelection(restored.selected, restored.prefix);
    },
  });

  function clearModel() {
    const previous = current;
    current = null;
    projectFiles.setModel(null);
    csv.setModel(null);
    measurements.setProject(null);
    workspace.setModel(null);
    project = null;
    previous?.reader?.abort();
    previous?.worker?.stop();
  }

  cancelLoad.addEventListener('click', () => {
    if (!current || cancelLoad.disabled) return;
    const { name } = current;
    clearModel();
    showStatus('cancelled', `${name} の読込を中止しました。ファイルを選び直せます。`);
    fileInput.focus();
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    const format = cadFormat(file.name);

    clearModel();
    const task = { name: file.name, reader: null, worker: null };
    current = task;
    showStatus('loading', `${file.name} を読み込んでいます…`);
    try {
      // Read the picker-granted File in its document before transferring the bytes to the worker.
      task.reader = new FileReader();
      const bytes = await readModelBytes(task.reader, file);
      if (current !== task) return;
      task.reader = null;
      task.worker = createGeometryWorker(source, wasm, error => {
        if (current !== task) return;
        clearModel();
        showStatus('error', error.message);
      });
      const model = await task.worker.load(file.name, bytes, stage => {
        const message = stage === 'import' ? `${format}形状を解析しています` : stages[stage];
        if (current === task) showStatus('loading', `${file.name}　${message}…`);
      });
      if (current !== task) return;
      const targetCount = await workspace.setModel(model, () => current === task);
      if (current !== task) return;
      csv.setModel(model, file.name);
      project = createMeasurementProject(model.calculatePlacement);
      measurements.setProject(project, file.name);
      projectFiles.setModel(model);
      showStatus('loaded', `${file.name} を読み込みました。${model.schema}・元の単位 ${model.unit.label}・測定対象 ${targetCount} 本（全エッジ ${model.edgeCount} 本）`);
    } catch (error) {
      if (current !== task) return;
      clearModel();
      showStatus('error', `${format}を読み込めませんでした。${error.message ?? error}`);
    }
  });

  showStatus('ready', 'STEPまたはIGESファイルを選択してください。');
}

try {
  start();
} catch (error) {
  showStatus('unavailable', `アプリを初期化できませんでした。${error.message ?? error}`);
}
