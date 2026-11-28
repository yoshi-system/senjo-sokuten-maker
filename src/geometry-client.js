export function createGeometryWorker(source, wasm, onFailure) {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  let worker;
  try {
    // A classic blob worker can start from a file: document's opaque origin.
    worker = new Worker(url);
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  const pending = new Map();
  let serial = 0;
  let stopped = false;

  function take(id) {
    const task = pending.get(id);
    pending.delete(id);
    task?.detach();
    return task;
  }

  function stop(error = new DOMException('CADの処理を中止しました。', 'AbortError')) {
    if (stopped) return;
    stopped = true;
    URL.revokeObjectURL(url);
    worker.terminate();
    for (const id of pending.keys()) take(id).reject(error);
  }

  function fail() {
    if (stopped) return;
    const error = new Error('CAD処理が停止しました。ファイルを選び直してください。');
    stop(error);
    onFailure(error);
  }

  worker.addEventListener('message', ({ data }) => {
    const { id, result, error, progress } = data;
    if (progress !== undefined) {
      pending.get(id)?.onProgress?.(progress);
      return;
    }
    const task = take(id);
    if (error !== undefined) task?.reject(new Error(error));
    else task?.resolve(result);
  });
  worker.addEventListener('message', () => URL.revokeObjectURL(url), { once: true });
  worker.addEventListener('error', fail);
  worker.addEventListener('messageerror', fail);

  function request(type, payload, { signal, onProgress, transfer = [] } = {}) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      if (stopped) throw new Error('CADの処理は終了しました。');
      const id = ++serial;
      const cancel = () => {
        take(id);
        worker.postMessage({ type: 'cancel', id });
        reject(signal.reason);
      };
      const detach = () => signal?.removeEventListener('abort', cancel);
      pending.set(id, { resolve, reject, detach, onProgress });
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        worker.postMessage({ id, type, payload }, transfer);
      } catch (error) {
        take(id);
        reject(error);
      }
    });
  }

  return {
    async load(name, bytes, onProgress) {
      const wasmCopy = wasm.slice(0);
      const model = await request('load', { name, bytes, wasm: wasmCopy }, { onProgress, transfer: [bytes, wasmCopy] });
      return {
        ...model,
        identify: () => request('identity'),
        calculatePlacement: (line, settings, { expectedCount, signal, onProgress }) => request('placement', {
          lineNumber: line.lineNumber, settings, expectedCount,
        }, { signal, onProgress }),
        matchPositions: (positions, options) => request('match', { positions }, options),
        placeBetween: (anchors, settings, toleranceMm, options) => request('interval', { anchors, settings, toleranceMm }, options),
      };
    },
    stop,
  };
}
