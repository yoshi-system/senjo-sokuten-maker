import { formatCoordinate } from './format-coordinate.js';

const columns = ['record_type', 'line_id', 'point_name', 'X', 'Y', 'Z', 'start_remainder_mm', 'end_remainder_mm'];

export function encodePointCsv(lines, { bom = true } = {}) {
  const records = [columns.join(',')];
  for (const { id, points, startRemainderMm, endRemainderMm } of lines) {
    const remainders = [startRemainderMm, endRemainderMm].map(value => Number.isFinite(value) ? formatCoordinate(value) : '');
    const firstRecord = records.length;
    for (const point of points) {
      if (point.valid === false || point.position?.length !== 3 || !point.position.every(Number.isFinite)) continue;
      records.push(row(['POINT', id, point.name, ...point.position.map(formatCoordinate), ...remainders]));
    }
    if (records.length === firstRecord && remainders.every(Boolean)) {
      records.push(row(['LINE_SUMMARY', id, '', '', '', '', ...remainders]));
    }
  }
  return (bom ? '\ufeff' : '') + records.join('\r\n') + '\r\n';
}

function row(fields) {
  return fields.map(value => {
    const field = String(value ?? '');
    return /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
  }).join(',');
}

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export function parsePointPosition(positionText) {
  const coordinates = positionText.map(value => decimal.test(value.trim()) ? Number(value) : NaN);
  return coordinates.every(Number.isFinite) ? coordinates : null;
}

export function readPointCsv(text) {
  const records = readRecords(text.replace(/^\ufeff/, ''));
  const header = records.shift();
  if (!header || header.error) throw new Error('CSVのヘッダーを読み取れません。');
  const fields = header.cells.map(cell => cell.trim().toLowerCase());
  const indices = {
    name: columnIndex(fields, ['point_name', 'name', '点名']),
    x: columnIndex(fields, ['x']), y: columnIndex(fields, ['y']), z: columnIndex(fields, ['z']),
    type: columnIndex(fields, ['record_type']),
  };
  if ([indices.name, indices.x, indices.y, indices.z].some(index => index < 0) || indices.type === -2) {
    throw new Error('CSVに点名（point_name）とX、Y、Zの列を1つずつ指定してください。');
  }

  const points = [];
  for (const { cells, line, error } of records) {
    const type = cells[indices.type]?.trim().toUpperCase() || 'POINT';
    if (type === 'LINE_SUMMARY' && !error && cells.length === fields.length) continue;
    const positionText = [indices.x, indices.y, indices.z].map(index => cells[index] ?? '');
    const position = parsePointPosition(positionText);
    let reason = error;
    if (!reason && cells.length !== fields.length) reason = 'ヘッダーと列数が一致しません。';
    if (!reason && type !== 'POINT') reason = 'レコード種別を確認できません。';
    if (!reason && !position) reason = 'XYZに有限の数値を指定してください。';
    points.push({ line, name: cells[indices.name] ?? '', positionText, position: reason ? null : position, reason });
  }
  return points;
}

function columnIndex(fields, aliases) {
  const matches = fields.flatMap((field, index) => aliases.includes(field) ? [index] : []);
  if (matches.length > 1) return -2;
  return matches[0] ?? -1;
}

function readRecords(text) {
  const records = [];
  let cells = [];
  let field = '';
  let state = 'bare';
  let line = 1;
  let start = line;
  let error = '';
  let hasContent = false;

  function fieldEnd() {
    cells.push(field);
    field = '';
    state = 'bare';
  }

  function recordEnd() {
    fieldEnd();
    if (hasContent) records.push({ cells, line: start, error });
    cells = [];
    hasContent = false;
    error = '';
  }

  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    const newline = character === '\r' || character === '\n';
    if (state === 'quoted') {
      if (character === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else state = 'closed';
      } else if (newline) {
        field += character;
        if (character === '\r' && text[i + 1] === '\n') field += text[++i];
        line++;
      } else field += character;
    } else if (newline) {
      recordEnd();
      if (character === '\r' && text[i + 1] === '\n') i++;
      start = ++line;
    } else {
      hasContent = true;
      if (character === ',') fieldEnd();
      else if (state === 'bare' && character === '"' && field === '') state = 'quoted';
      else {
        if (state === 'closed' || character === '"') error ||= 'CSVの引用符の位置を確認してください。';
        field += character;
      }
    }
  }
  if (state === 'quoted') error ||= 'CSVの引用符が閉じられていません。';
  recordEnd();
  return records;
}
