import { formatCoordinate } from './format-coordinate.js';
import { downloadLocalFile } from './local-download.js';
import { encodePointCsv, parsePointPosition, readPointCsv } from './point-csv.js';
import { markDuplicateNames } from './point-names.js';
import { validatePoint } from './point-validation.js';

export function createCsvWorkspace(container, { getCalculatedLines, onPointsChange, onFocusPoint }) {
  const find = id => container.querySelector(`#${id}`);
  const input = find('import-csv');
  const tolerance = find('csv-tolerance');
  const lock = find('csv-coordinate-lock');
  const append = find('append-calculated-points');
  const download = find('download-valid-csv');
  const bom = find('valid-csv-bom');
  const status = find('csv-status');
  const table = find('csv-point-table');
  const body = find('csv-points');
  const warning = find('csv-duplicate-warning');
  const first = find('interval-first');
  const second = find('interval-second');
  const mode = find('interval-mode');
  const count = find('interval-count');
  const pitch = find('interval-pitch');
  const place = find('add-interval-points');

  let model = null;
  let modelName = '';
  let csvName = '';
  let entries = [];
  let nextId = 1;
  let nameControls = [];
  let rowControls = [];
  let validLines = [];
  let addedSources = new WeakSet();
  let request = null;
  let lineId = line => `LINE_${line.lineNumber}`;

  function show(state, message) {
    status.dataset.state = state;
    status.textContent = message;
  }

  function newEntry(point, metadata) {
    return { id: nextId++, point, ...metadata };
  }

  function appendGenerated(point, metadata) {
    entries.push(newEntry({
      name: point.name,
      position: point.position,
      positionText: point.position.map(formatCoordinate),
      reason: '',
    }, metadata));
  }

  function updateCalculated() {
    append.disabled = !model || Boolean(request) || !getCalculatedLines().some(({ points }) => points.some(point => !addedSources.has(point)));
  }

  function updatePlaceButton() {
    place.disabled = Boolean(request) || !first.value || !second.value || first.value === second.value;
  }

  function updateIntervalChoices() {
    const choices = entries.filter(entry => entry.assessment?.valid);
    for (const select of [first, second]) {
      const previous = select.value;
      select.replaceChildren(new Option('点を選択', ''));
      for (const entry of choices) {
        const label = lineId(entry.assessment.hit.row);
        const origin = entry.source ? `${entry.source} ${entry.id}` : `CSV ${entry.point.line}行`;
        select.add(new Option(`${entry.point.name || '名称なし'} · ${label} · ${origin}`, entry.id));
      }
      select.value = choices.some(entry => String(entry.id) === previous) ? previous : '';
      select.disabled = Boolean(request) || choices.length < 2;
    }
    updatePlaceButton();
  }

  function assess(entry, limit) {
    if (!entry.source) return validatePoint(entry.point, entry.match, limit);
    return { valid: true, reason: '線上', hit: { row: { lineNumber: entry.lineNumber }, distanceMm: 0 } };
  }

  function renderAssessment({ report = true, fit = false } = {}) {
    const limit = tolerance.valueAsNumber;
    const validTolerance = Number.isFinite(limit) && limit >= 0;
    const busy = Boolean(request);
    const displayPoints = { valid: [], invalid: [] };
    tolerance.setAttribute('aria-invalid', String(!validTolerance));
    validLines = [];
    let validCount = 0;
    for (const controls of rowControls) {
      const { entry, tr, coordinateFields, name, lineCell, distanceCell, stateCell, focus, remove, apply } = controls;
      const { point } = entry;
      const assessment = validTolerance ? assess(entry, limit) : null;
      entry.assessment = assessment;
      const hit = assessment?.hit;
      const invalid = assessment?.valid === false;
      const position = point.position ?? parsePointPosition(point.positionText);
      const editing = !lock.checked && invalid;
      name.readOnly = busy;
      for (const { text, field } of coordinateFields) {
        text.hidden = editing;
        field.hidden = !editing;
        field.disabled = busy;
      }
      apply.hidden = !editing;
      apply.disabled = busy;
      remove.disabled = busy;
      focus.disabled = !position;
      lineCell.textContent = hit ? lineId(hit.row) : '—';
      distanceCell.textContent = hit ? formatCoordinate(hit.distanceMm) : '—';
      stateCell.textContent = assessment?.reason ?? '許容値を入力してください。';
      tr.toggleAttribute('data-invalid-point', invalid);
      if (position) displayPoints[assessment?.valid ? 'valid' : 'invalid'].push(position);

      if (assessment?.valid) {
        const id = lineId(hit.row);
        const { startRemainderMm, endRemainderMm } = entry;
        const last = validLines.at(-1);
        if (last?.id !== id || last.startRemainderMm !== startRemainderMm || last.endRemainderMm !== endRemainderMm) {
          validLines.push({ id, startRemainderMm, endRemainderMm, points: [] });
        }
        validLines.at(-1).points.push(point);
        validCount++;
      }
    }
    const merged = entries.some(entry => entry.source);
    download.textContent = merged ? '統合CSVを保存' : '有効点をCSVに保存';
    download.disabled = busy || !validCount || !validTolerance;
    input.disabled = busy || !model;
    tolerance.disabled = busy;
    lock.disabled = busy;
    updateCalculated();
    updateIntervalChoices();
    onPointsChange(displayPoints, fit);
    if (report && !busy) {
      if (!validTolerance) show('error', '許容値は0以上の有限の数値を指定してください。');
      else if (csvName || entries.length) {
        const summary = `全 ${entries.length} 点のうち有効 ${validCount} 点、無効 ${entries.length - validCount} 点。`;
        show('loaded', csvName ? `${csvName} を読み込みました。${summary}` : summary);
      } else {
        show('ready', 'CSVを読み込むか、計算した測点を追加してください。');
      }
    }
  }

  function renderRows(fit = false) {
    const fragment = document.createDocumentFragment();
    nameControls = [];
    rowControls = [];
    for (const entry of entries) {
      const { point } = entry;
      const rowLabel = entry.source ? `${entry.source} ${entry.id}` : `CSV ${point.line}行目`;
      const tr = document.createElement('tr');
      tr.insertCell().textContent = entry.source ?? String(point.line);
      const name = document.createElement('textarea');
      name.rows = 1;
      name.className = 'point-name';
      name.value = point.name;
      name.setAttribute('aria-label', `${rowLabel}の点名`);
      const duplicate = document.createElement('span');
      duplicate.className = 'duplicate-label';
      duplicate.textContent = '重複';
      tr.insertCell().append(name, duplicate);
      name.addEventListener('input', () => {
        point.name = name.value;
        markDuplicateNames(entries, nameControls, warning);
        updateIntervalChoices();
      });
      nameControls.push({ input: name, duplicate, point });

      const coordinateFields = point.positionText.map((value, axis) => {
        const text = document.createElement('span');
        text.textContent = value;
        const field = document.createElement('input');
        field.type = 'text';
        field.inputMode = 'decimal';
        field.value = value;
        field.setAttribute('aria-label', `${rowLabel}の${'XYZ'[axis]}座標`);
        tr.insertCell().append(text, field);
        return { text, field };
      });
      const lineCell = tr.insertCell();
      const distanceCell = tr.insertCell();
      const stateCell = tr.insertCell();
      stateCell.className = 'csv-assessment';
      const actions = tr.insertCell();
      actions.className = 'csv-row-actions';
      const focus = actionButton('位置を表示', rowLabel, () => {
        const position = point.position ?? parsePointPosition(point.positionText);
        if (position) onFocusPoint(position);
      });
      const remove = actionButton('削除', rowLabel, () => {
        if (request) return;
        if (entry.sourcePoint) addedSources.delete(entry.sourcePoint);
        entries = entries.filter(item => item !== entry);
        renderRows();
      });
      const apply = actionButton('座標を反映', rowLabel, () => editCoordinates(entry, coordinateFields));
      actions.append(focus, remove, apply);
      rowControls.push({ entry, tr, coordinateFields, name, lineCell, distanceCell, stateCell, focus, remove, apply });
      fragment.append(tr);
    }
    body.replaceChildren(fragment);
    table.hidden = !entries.length;
    markDuplicateNames(entries, nameControls, warning);
    renderAssessment({ fit });
  }

  async function runJob(message, failure, operate, commit) {
    if (!model || request) return;
    const active = model;
    const job = new AbortController();
    request = job;
    renderAssessment({ report: false });
    show('loading', message);
    try {
      const result = await operate(active, job.signal);
      if (request !== job) return;
      request = null;
      commit(result);
    } catch (error) {
      if (model !== active || (request && request !== job)) return;
      request = null;
      renderAssessment({ report: false });
      show('error', `${failure}${error.message ?? error}`);
    } finally {
      if (model === active && !request) input.value = '';
    }
  }

  function editCoordinates(entry, coordinateFields) {
    if (lock.checked || entry.assessment?.valid !== false) return;
    const positionText = coordinateFields.map(({ field }) => field.value);
    const position = parsePointPosition(positionText);
    if (!position) {
      show('error', 'XYZに有限の数値を指定してください。');
      return;
    }
    runJob('修正した座標を照合しています…', '座標を反映できませんでした。', async (active, signal) => {
      const [match] = await active.matchPositions([position], { signal });
      return match;
    }, match => {
      Object.assign(entry.point, { positionText, position, reason: '' });
      entry.match = match;
      renderRows(true);
    });
  }

  input.addEventListener('change', () => {
    const file = input.files[0];
    if (!file) return;
    const previous = csvName ? `表示中のCSVは ${csvName} です。` : '';
    runJob(`${file.name} を読み込み、対象線との距離を確認しています…`, 'CSVを読み込めませんでした。', async (active, signal) => {
      let text;
      const bytes = await file.arrayBuffer();
      signal.throwIfAborted();
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new Error(`UTF-8のCSVを選択してください。${previous}`);
      }
      try {
        const points = readPointCsv(text);
        const matches = await active.matchPositions(points.map(point => point.position), {
          signal,
          onProgress({ done, total }) {
            if (!signal.aborted) show('loading', `${file.name} の座標を照合しています… ${done} / ${total} 点`);
          },
        });
        return { points, matches };
      } catch (error) {
        throw new Error(`${error.message ?? error}${previous}`, { cause: error });
      }
    }, ({ points, matches }) => {
      entries = [...points.map((point, index) => newEntry(point, { match: matches[index] })), ...entries.filter(entry => entry.source)];
      csvName = file.name;
      lock.checked = true;
      renderRows(true);
    });
  });

  append.addEventListener('click', () => {
    if (request) return;
    for (const { line, points, startRemainderMm, endRemainderMm } of getCalculatedLines()) {
      for (const point of points) {
        if (addedSources.has(point)) continue;
        addedSources.add(point);
        appendGenerated(point, { source: '計算', lineNumber: line.lineNumber, sourcePoint: point, startRemainderMm, endRemainderMm });
      }
    }
    renderRows();
  });

  for (const select of [first, second]) select.addEventListener('change', updatePlaceButton);
  function showIntervalFields() {
    find('interval-count-field').hidden = mode.value !== 'count';
    find('interval-pitch-field').hidden = mode.value !== 'pitch';
  }
  mode.addEventListener('change', showIntervalFields);
  place.addEventListener('click', () => {
    if (place.disabled) return;
    const anchors = [first.value, second.value].map(id => {
      const entry = entries.find(item => String(item.id) === id);
      return { position: entry.point.position, lineNumber: entry.assessment.hit.row.lineNumber };
    });
    const settings = { mode: mode.value, count: count.valueAsNumber, pitchMm: pitch.valueAsNumber };
    const limit = tolerance.valueAsNumber;
    runJob('選んだ2点間に測点を配置しています…', '2点間に配置できませんでした。', (active, signal) => {
      return active.placeBetween(anchors, settings, limit, { signal });
    }, ({ lineNumber, points }) => {
      const usedNames = new Set(entries.map(({ point }) => point.name));
      for (const group of getCalculatedLines()) for (const point of group.points) usedNames.add(point.name);
      let serial = 1;
      for (const point of points) {
        let name;
        do { name = `P${String(serial++).padStart(4, '0')}`; } while (usedNames.has(name));
        appendGenerated({ ...point, name }, { source: '2点間', lineNumber });
      }
      renderRows();
      if (!points.length) show('loaded', '指定したピッチでは2点間に追加できる点がありません。');
    });
  });

  tolerance.addEventListener('input', () => renderAssessment());
  lock.addEventListener('change', () => renderRows());
  download.addEventListener('click', () => {
    if (!validLines.length || request) return;
    const suffix = entries.some(entry => entry.source) ? 'merged-points' : 'valid-points';
    const filename = `${modelName.replace(/\.[^.]+$/, '') || 'senjo'}-${suffix}.csv`;
    downloadLocalFile(encodePointCsv(validLines, { bom: bom.checked }), 'text/csv;charset=utf-8', filename);
  });

  return {
    updateCalculated,
    setModel(next, name = '') {
      request?.abort();
      request = null;
      model = next;
      modelName = name;
      csvName = '';
      entries = [];
      nextId = 1;
      addedSources = new WeakSet();
      input.value = '';
      lock.checked = true;
      mode.value = 'count';
      count.value = count.defaultValue;
      pitch.value = pitch.defaultValue;
      showIntervalFields();
      container.hidden = !model;
      renderRows();
    },
    setLineId(getLineId) {
      lineId = getLineId;
      renderAssessment({ report: false });
    },
  };
}

function actionButton(label, rowLabel, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('aria-label', `${rowLabel}の${label}`);
  button.addEventListener('click', action);
  return button;
}
