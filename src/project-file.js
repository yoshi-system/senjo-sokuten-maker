import { createMeasurementProject } from './measurement-project.js';
import { defaultPlacement } from './point-placement.js';

const projectFormat = 'senjo-sokuten-project';
const version = 1;
const lineToleranceMm = 1e-6;

export async function identifyModelFile(name, bytes) {
  if (!globalThis.crypto?.subtle) throw new Error('この環境ではモデルのSHA-256を計算できません。');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
  return { name, size: bytes.byteLength, sha256 };
}

export function encodeProjectFile(identity, rows, { prefix, selected, project }) {
  const lines = [];
  const chosen = new Set(selected);
  for (const line of rows) {
    if (!line.direction) continue;
    const snapshot = project.snapshot(line);
    if (!snapshot && !chosen.has(line)) continue;
    const { settings, points } = snapshot ?? { settings: defaultPlacement, points: null };
    lines.push({
      id: `${prefix}${line.lineNumber}`,
      kind: line.kind,
      start: line.direction.start,
      end: line.direction.end,
      lengthMm: line.lengthMm,
      selected: chosen.has(line),
      settings,
      pointNames: points?.map(({ distanceMm, name }) => ({ distanceMm, name })) ?? null,
    });
  }
  return JSON.stringify({ format: projectFormat, version, model: identity, linePrefix: prefix, nextSerial: project.nextSerial, lines }, null, 2) + '\n';
}

export function readProjectFile(text) {
  let data;
  try {
    data = JSON.parse(text.replace(/^\ufeff/, ''));
  } catch {
    throw new Error('プロジェクトファイルのJSONを読み取れません。');
  }
  if (data?.format !== projectFormat || data.version !== version) {
    throw new Error('対応する形式のプロジェクトファイルを選択してください。');
  }
  if (typeof data.model?.name !== 'string' || !Number.isSafeInteger(data.model.size) || data.model.size < 0
      || typeof data.model.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(data.model.sha256)) {
    throw new Error('プロジェクトの元モデル情報を確認できません。');
  }
  if (typeof data.linePrefix !== 'string' || /[\r\n]/.test(data.linePrefix)
      || !Number.isSafeInteger(data.nextSerial) || data.nextSerial < 1 || !Array.isArray(data.lines)) {
    throw new Error('プロジェクトの線IDや点名連番を確認できません。');
  }
  const ids = new Set();
  for (const line of data.lines) {
    if (!validLine(line)) throw new Error('プロジェクトに不正な線・配置設定・点名があります。');
    if (ids.has(line.id)) throw new Error(`プロジェクトの線ID ${line.id} が重複しています。`);
    ids.add(line.id);
  }
  return data;
}

export async function prepareProjectRestore(data, identity, rows, calculatePlacement, isCurrent, signal) {
  if (data.model.sha256 !== identity.sha256 || data.model.size !== identity.size) {
    throw new Error(`読み込んだモデルは保存時の元モデル ${data.model.name} と一致しません。`);
  }

  const targets = rows.filter(row => row.direction);
  const matches = [];
  const warnings = [];
  const project = createMeasurementProject(calculatePlacement);
  for (const saved of data.lines) {
    const matching = targets.filter(line => sameShape(line, saved));
    if (matching.length !== 1 || `${data.linePrefix}${matching[0].lineNumber}` !== saved.id) {
      const reason = matching.length > 1 ? '同じ照合情報の線が複数あります。' : '線IDと形状が一致する線を特定できません。';
      warnings.push({ id: saved.id, reason });
      continue;
    }
    const line = matching[0];
    const { mode, count, pitchMm, includeStart, includeEnd } = saved.settings;
    project.setSettings(line, { mode, count: count ?? NaN, pitchMm: pitchMm ?? NaN, includeStart, includeEnd });
    matches.push({ line, saved });
  }
  if (data.lines.length && !matches.length) return { project: null, restoredCount: 0, warnings };

  const computed = matches.filter(({ saved }) => saved.pointNames !== null);
  const expectedCounts = new Map(computed.map(({ line, saved }) => [line, saved.pointNames.length]));
  if (!await project.calculate(computed.map(({ line }) => line), isCurrent, { expectedCounts, signal }) || !isCurrent()) return null;
  for (const { line, saved } of computed) {
    const placement = project.placement(line);
    const points = placement?.points;
    if (points?.length !== saved.pointNames.length
        || !saved.pointNames.every((point, index) => Math.abs(point.distanceMm - points[index].distanceMm) <= lineToleranceMm)) {
      warnings.push({ id: saved.id, reason: placement?.error ?? '再計算後の位置が保存時の測点と一致しません。' });
      project.discardPlacement(line);
      continue;
    }
    for (let i = 0; i < points.length; i++) points[i].name = saved.pointNames[i].name;
  }
  project.restoreSerial(data.nextSerial);

  return {
    project,
    prefix: data.linePrefix,
    selected: matches.filter(({ saved }) => saved.selected).map(({ line }) => line),
    restoredCount: matches.length,
    warnings,
  };
}

function validLine(line) {
  if (typeof line?.id !== 'string' || !['line', 'circle', 'bspline'].includes(line.kind)
      || !isPoint(line.start) || !isPoint(line.end) || !Number.isFinite(line.lengthMm) || line.lengthMm <= 0) return false;
  const settings = line.settings;
  if (typeof line.selected !== 'boolean' || !['count', 'pitch'].includes(settings?.mode)
      || !(settings.count === null || Number.isFinite(settings.count))
      || !(settings.pitchMm === null || Number.isFinite(settings.pitchMm))
      || typeof settings.includeStart !== 'boolean' || typeof settings.includeEnd !== 'boolean') return false;
  return line.pointNames === null || (Array.isArray(line.pointNames) && line.pointNames.every((point, index) => (
    typeof point?.name === 'string' && Number.isFinite(point.distanceMm) && point.distanceMm >= 0
    && (index === 0 || point.distanceMm > line.pointNames[index - 1].distanceMm)
  )));
}

function isPoint(value) {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

function sameShape(line, saved) {
  const { start, end } = line.direction;
  return line.kind === saved.kind && Math.abs(line.lengthMm - saved.lengthMm) <= lineToleranceMm
    && distance(start, saved.start) <= lineToleranceMm && distance(end, saved.end) <= lineToleranceMm;
}

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
