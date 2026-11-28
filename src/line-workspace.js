import { createModelPreview } from './model-preview.js';
import { formatCoordinate } from './format-coordinate.js';

const kinds = new Map([
  ['line', '直線'], ['bspline', 'B-spline'], ['ellipse', '楕円弧・楕円'],
  ['hyperbola', '双曲線'], ['parabola', '放物線'], ['bezier', 'Bézier'], ['offset', 'オフセット'],
]);
const linePageSize = 100;

export function createLineWorkspace(container, onSelection) {
  const find = id => container.querySelector(`#${id}`);
  const body = find('model-lines');
  const prefix = find('line-prefix');
  const count = find('selection-count');
  const selectAll = find('select-all');
  const clearSelection = find('clear-selection');
  const noLines = find('no-lines');
  const detail = find('line-detail');
  const detailId = find('detail-id');
  const detailStart = find('detail-start');
  const detailEnd = find('detail-end');
  const pager = find('line-pager');
  const previous = find('previous-lines');
  const next = find('next-lines');
  const range = find('line-range');
  const rowsByInput = new WeakMap();
  const selected = new Set();
  let controls = new Map();
  let allRows = [];
  let targets = [];
  let active = null;
  let page = 0;
  let modelSerial = 0;

  const preview = createModelPreview(find('model-preview'), row => {
    changeSelection(row, !selected.has(row));
  });

  function lineId(row) {
    return `${prefix.value}${row.lineNumber}`;
  }

  function updateControl(row, checked) {
    const control = controls.get(row);
    if (!control) return;
    control.checkbox.checked = checked;
    control.tr.toggleAttribute('data-selected', checked);
  }

  function updateDetail() {
    detail.hidden = !active;
    if (!active) return;
    detailId.textContent = lineId(active);
    detailStart.textContent = active.direction.start.map(formatCoordinate).join(', ');
    detailEnd.textContent = active.direction.end.map(formatCoordinate).join(', ');
  }

  function updateSelection() {
    count.textContent = `${selected.size} / ${targets.length} 本選択`;
    selectAll.disabled = selected.size === targets.length;
    clearSelection.disabled = selected.size === 0;
    updateDetail();
    preview.setSelection(selected);
    publishSelection();
  }

  function publishSelection() {
    onSelection(targets.filter(row => selected.has(row)), active, lineId);
  }

  function updateLineIds() {
    for (const row of targets) {
      const control = controls.get(row);
      if (!control) continue;
      control.idCell.textContent = lineId(row);
      control.checkbox.setAttribute('aria-label', `${lineId(row)} を選択`);
    }
  }

  function changeSelection(row, checked) {
    if (!row.direction) return;
    updateControl(row, checked);
    if (checked) {
      selected.add(row);
      active = row;
    } else {
      selected.delete(row);
      if (active === row) {
        active = null;
        for (const remaining of selected) active = remaining;
      }
    }
    updateSelection();
  }

  function makeRow(row, nextControls) {
    const tr = document.createElement('tr');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.disabled = !row.direction;
    tr.toggleAttribute('data-target', Boolean(row.direction));
    const selectionCell = tr.insertCell();
    selectionCell.append(checkbox);
    const idCell = tr.insertCell();
    idCell.textContent = row.direction ? lineId(row) : (row.sourceId ?? '—');
    checkbox.setAttribute('aria-label', row.direction ? `${lineId(row)} を選択` : '選択対象外');
    tr.insertCell().textContent = row.kind === 'circle' ? (row.closed ? '円' : '円弧') : (kinds.get(row.kind) ?? row.kind ?? '不明');
    tr.insertCell().textContent = Number.isFinite(row.lengthMm) ? row.lengthMm.toFixed(3) : '—';
    tr.insertCell().textContent = row.direction ? '測定対象' : row.reason;
    nextControls.set(row, { tr, checkbox, idCell });
    rowsByInput.set(checkbox, row);
    return tr;
  }

  function renderRows() {
    const nextControls = new Map();
    const fragment = document.createDocumentFragment();
    const first = page * linePageSize;
    const visibleRows = allRows.slice(first, first + linePageSize);
    for (const row of visibleRows) {
      fragment.append(makeRow(row, nextControls));
    }
    controls = nextControls;
    body.replaceChildren(fragment);
    for (const row of visibleRows) {
      if (selected.has(row)) updateControl(row, true);
    }

    const pageCount = Math.ceil(allRows.length / linePageSize);
    pager.hidden = allRows.length <= linePageSize;
    previous.disabled = page === 0;
    next.disabled = page >= pageCount - 1;
    range.textContent = allRows.length ? `${first + 1}–${first + visibleRows.length} / ${allRows.length}` : '';
  }

  body.addEventListener('change', event => {
    const row = rowsByInput.get(event.target);
    if (row) changeSelection(row, event.target.checked);
  });
  prefix.addEventListener('input', () => {
    updateLineIds();
    updateDetail();
    publishSelection();
  });
  selectAll.addEventListener('click', () => {
    for (const row of targets) {
      selected.add(row);
      updateControl(row, true);
    }
    active ??= targets[0] ?? null;
    updateSelection();
  });
  clearSelection.addEventListener('click', () => {
    for (const row of selected) updateControl(row, false);
    selected.clear();
    active = null;
    updateSelection();
  });
  previous.addEventListener('click', () => {
    if (page === 0) return;
    page--;
    renderRows();
  });
  next.addEventListener('click', () => {
    if ((page + 1) * linePageSize >= allRows.length) return;
    page++;
    renderRows();
  });
  find('zoom-in').addEventListener('click', () => preview.zoom(1.25));
  find('zoom-out').addEventListener('click', () => preview.zoom(0.8));
  find('reset-view').addEventListener('click', preview.reset);

  return {
    setMeasurementPoints: preview.setMeasurementPoints,
    setCsvPoints: preview.setCsvPoints,
    focusPoint: preview.focusPoint,
    selectionState() {
      return { prefix: prefix.value, selected: targets.filter(row => selected.has(row)) };
    },
    restoreSelection(rows, nextPrefix) {
      prefix.value = nextPrefix;
      updateLineIds();
      selected.clear();
      active = null;
      const chosen = new Set(rows);
      for (const target of targets) {
        const checked = chosen.has(target);
        updateControl(target, checked);
        if (checked) {
          selected.add(target);
          active = target;
        }
      }
      updateSelection();
    },
    async setModel(model, isCurrent = () => true) {
      const serial = ++modelSerial;
      const current = () => serial === modelSerial && isCurrent();
      const rows = model?.rows ?? [];
      allRows = [];
      targets = [];
      controls = new Map();
      selected.clear();
      active = null;
      page = 0;
      body.replaceChildren();
      pager.hidden = true;
      range.textContent = '';
      if (!model) {
        container.hidden = true;
        noLines.hidden = true;
        prefix.disabled = true;
        preview.setModel([]);
        updateSelection();
        return 0;
      }

      allRows = rows;
      targets = rows.filter(row => row.direction);
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!current()) return null;
      preview.setModel(rows);
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!current()) return null;

      renderRows();
      container.hidden = false;
      noLines.hidden = targets.length > 0;
      prefix.disabled = targets.length === 0;
      updateSelection();
      return targets.length;
    },
  };
}
