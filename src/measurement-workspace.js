import { formatCoordinate } from './format-coordinate.js';
import { downloadLocalFile } from './local-download.js';
import { encodePointCsv } from './point-csv.js';
import { markDuplicateNames } from './point-names.js';

const pageSize = 100;

export function createMeasurementWorkspace(container, onPointsChange) {
  const find = id => container.querySelector(`#${id}`);
  const calculate = find('calculate-points');
  const status = find('placement-status');
  const controls = find('placement-controls');
  const settingsLine = find('placement-line');
  const mode = find('placement-mode');
  const countInput = find('point-count');
  const pitchInput = find('point-pitch');
  const includeStart = find('include-start');
  const includeEnd = find('include-end');
  const countField = find('point-count-field');
  const pitchFields = find('pitch-fields');
  const summary = find('placement-summary');
  const resultsBody = find('placement-results');
  const total = find('point-total');
  const download = find('download-csv');
  const bom = find('csv-bom');
  const warning = find('duplicate-warning');
  const empty = find('empty-points');
  const table = find('point-table');
  const pointsBody = find('measurement-points');
  const pager = find('point-pager');
  const previous = find('previous-points');
  const next = find('next-points');
  const range = find('point-range');
  let project = null;
  let filename = '';
  let selection = [];
  let selectedSetting = null;
  let lineId;
  let displayedPoints = [];
  let nameControls = [];
  let page = 0;
  let running = null;

  function setStatus(state, message) {
    status.dataset.state = state;
    status.textContent = message;
  }

  function updateButton() {
    calculate.textContent = running ? '計算を中止' : '測点を計算';
    calculate.disabled = selection.length === 0;
  }

  function renderFields() {
    if (!selectedSetting) return;
    const settings = project.settings(selectedSetting);
    mode.value = settings.mode;
    countInput.min = selectedSetting.closed ? '1' : '2';
    countInput.value = Number.isFinite(settings.count) ? settings.count : '';
    pitchInput.value = Number.isFinite(settings.pitchMm) ? settings.pitchMm : '';
    includeStart.checked = settings.includeStart;
    includeEnd.checked = settings.includeEnd;
    updateModeFields();
  }

  function updateModeFields() {
    countField.hidden = mode.value !== 'count';
    pitchFields.hidden = mode.value !== 'pitch';
  }

  function populateLineChoices() {
    const choices = document.createDocumentFragment();
    for (const line of selection) {
      const option = document.createElement('option');
      option.value = String(line.lineNumber);
      option.textContent = lineId(line);
      choices.append(option);
    }
    settingsLine.replaceChildren(choices);
    if (selectedSetting) settingsLine.value = String(selectedSetting.lineNumber);
    controls.hidden = selection.length === 0;
    renderFields();
  }

  function refreshResults() {
    const fragment = document.createDocumentFragment();
    const points = [];
    let complete = 0;
    let failed = 0;
    for (const line of selection) {
      const result = project.placement(line);
      const row = document.createElement('tr');
      row.insertCell().textContent = lineId(line);
      if (!result || result.error) {
        const note = row.insertCell();
        note.colSpan = 3;
        note.textContent = result?.error ?? '未計算';
        if (result?.error) {
          note.className = 'placement-error';
          failed++;
        }
      } else {
        addNumber(row, String(result.points.length));
        addNumber(row, formatCoordinate(result.startRemainderMm));
        addNumber(row, formatCoordinate(result.endRemainderMm));
        for (const point of result.points) points.push({ line, point });
        complete++;
      }
      fragment.append(row);
    }
    resultsBody.replaceChildren(fragment);
    summary.hidden = selection.length === 0;
    displayedPoints = points;
    onPointsChange(points.map(({ point }) => point.position));
    download.disabled = complete === 0;
    page = Math.min(page, Math.max(0, Math.ceil(points.length / pageSize) - 1));
    paintPointPage();
    updateButton();
    return { complete, failed };
  }

  function paintPointPage() {
    total.textContent = `${displayedPoints.length} 点`;
    table.hidden = displayedPoints.length === 0;
    empty.hidden = displayedPoints.length > 0;
    const first = page * pageSize;
    const last = Math.min(first + pageSize, displayedPoints.length);
    pager.hidden = displayedPoints.length <= pageSize;
    previous.disabled = page === 0;
    next.disabled = last >= displayedPoints.length;
    range.textContent = `${first + 1}–${last} / ${displayedPoints.length}`;

    const fragment = document.createDocumentFragment();
    nameControls = [];
    for (let index = first; index < last; index++) {
      const { line, point } = displayedPoints[index];
      const row = document.createElement('tr');
      row.insertCell().textContent = lineId(line);

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'point-name';
      input.value = point.name;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-label', `${index + 1}番目の点名`);
      const duplicate = document.createElement('span');
      duplicate.className = 'duplicate-label';
      duplicate.textContent = '重複';
      row.insertCell().append(input, duplicate);
      input.addEventListener('input', () => {
        point.name = input.value;
        markDuplicates();
      });
      nameControls.push({ input, duplicate, point });
      for (const coordinate of point.position) addNumber(row, formatCoordinate(coordinate));
      fragment.append(row);
    }
    pointsBody.replaceChildren(fragment);
    markDuplicates();
  }

  function markDuplicates() {
    markDuplicateNames(displayedPoints, nameControls, warning);
  }

  function cancelCalculation() {
    running?.abort();
    running = null;
  }

  function handleSettingsChange() {
    if (!selectedSetting) return;
    cancelCalculation();
    project.setSettings(selectedSetting, {
      mode: mode.value,
      count: countInput.valueAsNumber,
      pitchMm: pitchInput.valueAsNumber,
      includeStart: includeStart.checked,
      includeEnd: includeEnd.checked,
    });
    updateModeFields();
    page = 0;
    refreshResults();
    if (project.placement(selectedSetting)?.points) setStatus('ready', '選択した線をまとめて計算できます。');
    else setStatus('ready', '変更した条件で測点を計算してください。');
  }

  calculate.addEventListener('click', async () => {
    if (running) {
      cancelCalculation();
      setStatus('cancelled', '測点の計算を中止しました。');
      updateButton();
      return;
    }
    if (!project || !selection.length) return;
    const request = new AbortController();
    running = request;
    const current = () => running === request;
    setStatus('working', '測点を計算しています…');
    updateButton();

    try {
      if (!await project.calculate(selection, current, {
        signal: request.signal,
        onProgress(index, lineCount, { done, total }) {
          if (current()) setStatus('working', `測点を計算しています… ${index + 1} / ${lineCount} 本目（${done} / ${total} 点）`);
        },
      }) || !current()) return;
      page = 0;
      const { complete, failed } = refreshResults();
      running = null;
      updateButton();
      const calculated = `${complete} 本の線で ${displayedPoints.length} 点を計算しました。`;
      setStatus(failed ? 'error' : 'done', failed ? `${calculated} 計算できなかった ${failed} 本は、一覧で理由を確認してください。` : calculated);
    } catch (error) {
      if (!current()) return;
      running = null;
      updateButton();
      setStatus('error', `測点を計算できませんでした。${error.message ?? error}`);
    }
  });

  settingsLine.addEventListener('change', () => {
    selectedSetting = selection.find(line => String(line.lineNumber) === settingsLine.value) ?? null;
    renderFields();
  });
  for (const input of [mode, countInput, pitchInput, includeStart, includeEnd]) {
    input.addEventListener('input', handleSettingsChange);
  }
  function calculatedLines() {
    const completed = [];
    for (const line of selection) {
      const result = project.placement(line);
      if (result?.points) completed.push({ line, ...result });
    }
    return completed;
  }

  download.addEventListener('click', () => {
    const lines = calculatedLines().map(result => ({ id: lineId(result.line), ...result }));
    if (lines.length) {
      const csv = encodePointCsv(lines, { bom: bom.checked });
      downloadLocalFile(csv, 'text/csv;charset=utf-8', filename);
    }
  });
  previous.addEventListener('click', () => { page--; paintPointPage(); });
  next.addEventListener('click', () => { page++; paintPointPage(); });

  return {
    calculatedLines,
    setProject(nextProject, modelName = '') {
      cancelCalculation();
      project = nextProject;
      filename = `${modelName.replace(/\.[^.]+$/, '') || 'senjo'}-points.csv`;
      selection = [];
      selectedSetting = null;
      page = 0;
      container.hidden = !project;
      populateLineChoices();
      setStatus('ready', '一覧または3Dプレビューで測定線を選択してください。');
      refreshResults();
    },
    setSelection(lines, active, getLineId) {
      if (!project) return;
      const changed = lines.length !== selection.length || lines.some((line, index) => line !== selection[index]);
      selection = lines;
      lineId = getLineId;
      if (changed) {
        cancelCalculation();
        page = 0;
        selectedSetting = active ?? lines[0] ?? null;
        setStatus('ready', lines.length ? '線ごとに配置条件を設定し、選択した線をまとめて計算できます。'
          : '一覧または3Dプレビューで測定線を選択してください。');
      }
      populateLineChoices();
      refreshResults();
    },
  };
}

function addNumber(row, text) {
  const cell = row.insertCell();
  cell.textContent = text;
  cell.className = 'numeric-cell';
}
