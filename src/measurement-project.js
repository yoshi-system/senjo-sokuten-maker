import { defaultPlacement } from './point-placement.js';

export function createMeasurementProject(calculatePlacement) {
  const lines = new Map();
  let nextSerial = 1;

  function record(line) {
    if (!lines.has(line)) {
      lines.set(line, { settings: defaultPlacement, result: null, error: null });
    }
    return lines.get(line);
  }

  function placement(line) {
    const entry = record(line);
    const key = settingsKey(entry.settings);
    if (entry.error?.key === key) return { error: entry.error.message };
    return entry.result?.key === key ? entry.result : null;
  }

  function setSettings(line, settings) {
    record(line).settings = settings;
  }

  async function calculate(selectedLines, isCurrent, { expectedCounts, signal, onProgress } = {}) {
    const prepared = [];
    for (const line of selectedLines) {
      if (!isCurrent()) return false;
      const entry = record(line);
      const settings = entry.settings;
      const key = settingsKey(settings);
      if (entry.result?.key === key) {
        prepared.push({ entry, key });
        continue;
      }
      try {
        const lineIndex = prepared.length;
        const result = await calculatePlacement(line, settings, {
          expectedCount: expectedCounts?.get(line),
          signal,
          onProgress: onProgress && (progress => onProgress(lineIndex, selectedLines.length, progress)),
        });
        prepared.push({ entry, key, result: { ...result, key } });
      } catch (error) {
        if (!isCurrent()) return false;
        prepared.push({ entry, key, error: error.message ?? String(error) });
      }
    }
    if (!isCurrent()) return false;

    // Keep generated names unique across the whole file, including points on
    // deselected lines and names the user has already assigned manually.
    const reserved = new Set();
    for (const entry of lines.values()) {
      for (const point of entry.result?.points ?? []) reserved.add(point.name);
    }
    let serial = nextSerial;
    function generateName() {
      let name;
      do {
        if (serial >= Number.MAX_SAFE_INTEGER) throw new Error('点名の連番が扱える範囲を超えています。');
        name = `P${String(serial++).padStart(4, '0')}`;
      } while (reserved.has(name));
      reserved.add(name);
      return name;
    }

    for (const { entry, result } of prepared) {
      if (result) assignNames(result, entry.result?.points ?? [], generateName);
    }
    for (const { entry, key, result, error } of prepared) {
      entry.error = error ? { key, message: error } : null;
      if (result) entry.result = result;
    }
    nextSerial = serial;
    return true;
  }

  return {
    settings: line => record(line).settings,
    setSettings,
    placement,
    calculate,
    snapshot(line) {
      const entry = lines.get(line);
      return entry ? { settings: entry.settings, points: placement(line)?.points ?? null } : null;
    },
    discardPlacement(line) {
      const entry = record(line);
      entry.result = null;
      entry.error = null;
    },
    get nextSerial() { return nextSerial; },
    restoreSerial(serial) { nextSerial = serial; },
  };
}

function assignNames(result, previous, generateName) {
  const tolerance = 16 * Number.EPSILON * Math.max(1, result.lengthMm);
  const previousSeam = previous.find(point => point.atClosedSeam);
  let index = 0;
  for (const point of result.points) {
    if (point.atClosedSeam) {
      point.name = previousSeam?.name ?? generateName();
      continue;
    }
    while (index < previous.length
        && (previous[index].atClosedSeam || previous[index].distanceMm < point.distanceMm - tolerance)) index++;
    const match = previous[index];
    point.name = match && Math.abs(match.distanceMm - point.distanceMm) <= tolerance ? previous[index++].name : generateName();
  }
}

function settingsKey({ mode, count, pitchMm, includeStart, includeEnd }) {
  return mode === 'count' ? `count:${count}` : `${mode}:${pitchMm}:${includeStart}:${includeEnd}`;
}
