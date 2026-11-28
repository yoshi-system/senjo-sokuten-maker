import { downloadLocalFile } from './local-download.js';
import { encodeProjectFile, prepareProjectRestore, readProjectFile } from './project-file.js';

export function createProjectWorkspace(container, { capture, apply }) {
  const find = id => container.querySelector(`#${id}`);
  const save = find('save-project');
  const open = find('open-project');
  const status = find('project-status');
  const warnings = find('project-warnings');
  let current = null;
  let request = null;

  function show(state, message, problems = []) {
    status.dataset.state = state;
    status.textContent = message;
    const rows = document.createDocumentFragment();
    for (const problem of problems) {
      const row = document.createElement('li');
      row.textContent = `${problem.id} — ${problem.reason}`;
      rows.append(row);
    }
    warnings.hidden = !problems.length;
    warnings.replaceChildren(rows);
  }

  function updateControls() {
    const enabled = Boolean(current?.identity) && !request;
    save.disabled = !enabled;
    open.disabled = !enabled;
  }

  save.addEventListener('click', () => {
    if (!current?.identity || request) return;
    try {
      const filename = `${current.identity.name.replace(/\.[^.]+$/, '') || 'senjo'}.senjo-project.json`;
      const payload = encodeProjectFile(current.identity, current.model.rows, capture());
      downloadLocalFile(payload, 'application/json;charset=utf-8', filename);
      show('saved', `${filename} を保存しました。`);
    } catch (error) {
      show('error', `プロジェクトを保存できませんでした。${error.message ?? error}`);
    }
  });

  open.addEventListener('change', async () => {
    const file = open.files[0];
    if (!file || !current?.identity || request) return;
    const active = current;
    const reading = new AbortController();
    request = reading;
    const isCurrent = () => current === active && request === reading;
    updateControls();
    show('restoring', `${file.name} を開き、元モデルと照合しています…`);
    try {
      const bytes = await file.arrayBuffer();
      if (!isCurrent()) return;
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new Error('UTF-8のプロジェクトファイルを選択してください。');
      }
      const data = readProjectFile(text);
      const { rows, calculatePlacement } = active.model;
      const restored = await prepareProjectRestore(data, active.identity, rows, calculatePlacement, isCurrent, reading.signal);
      if (!restored || !isCurrent()) return;
      if (restored.project) apply(restored, active.identity.name);
      const message = `${file.name} から ${restored.restoredCount} 本の線を照合しました。`;
      show(restored.warnings.length ? 'partial' : 'restored', restored.warnings.length
        ? `${message} 復元できなかった項目を以下に表示します。`
        : `${message} 作業状態を復元しました。`, restored.warnings);
    } catch (error) {
      if (isCurrent()) show('error', `プロジェクトを復元できませんでした。${error.message ?? error}`);
    } finally {
      if (isCurrent()) {
        request = null;
        open.value = '';
        updateControls();
      }
    }
  });

  return {
    setModel(model) {
      request?.abort();
      request = null;
      current = model ? { model, identity: null } : null;
      const active = current;
      container.hidden = !model;
      open.value = '';
      updateControls();
      if (!model) {
        show('empty', '');
        return;
      }
      show('hashing', '元モデルのSHA-256を計算しています…');
      model.identify().then(identity => {
        if (current !== active) return;
        active.identity = identity;
        updateControls();
        show('ready', 'このモデルに対する線の選択・配置設定・点名を保存できます。');
      }).catch(error => {
        if (current === active) show('error', `プロジェクト機能を利用できません。${error.message ?? error}`);
      });
    },
  };
}
