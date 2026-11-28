const defaultYaw = Math.PI / 6;
const defaultPitch = Math.PI / 5;
const pickRadiusPx = 8;
const pointRadiusPx = 4;
const pointColors = { measurement: '#ff7ea6', csv: '#93d2ff', invalid: '#ff524f' };

export function createModelPreview(canvas, onPick) {
  const context = canvas.getContext('2d');
  let paths = [];
  let selected = new Set();
  const pointLayers = new Map();
  let modelBounds = { center: [0, 0, 0], radius: 1 };
  let bounds = modelBounds;
  let yaw = defaultYaw;
  let pitch = defaultPitch;
  let magnification = 1;
  let pointer = null;
  let needsProjection = true;
  let frame = 0;

  function schedule(project = false) {
    needsProjection ||= project;
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function draw() {
    frame = 0;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      needsProjection = true;
    }

    const rotation = makeRotation(yaw, pitch);
    if (needsProjection) {
      const scale = 0.43 * Math.min(width, height) * magnification / bounds.radius;
      const projection = { rotation, center: bounds.center, scale, x: width / 2, y: height / 2 };
      for (const { points, screen } of paths) {
        projectCoordinates(points, screen, projection);
      }
      for (const { points, screen } of pointLayers.values()) projectCoordinates(points, screen, projection);
      needsProjection = false;
    }

    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    drawPaths('#8196a5', 1, row => !row.direction);
    drawPaths('#62e3cf', 2, row => row.direction && !selected.has(row));
    drawPaths('#ffcc75', 3, row => selected.has(row));
    for (const [key, color] of Object.entries(pointColors)) {
      const layer = pointLayers.get(key);
      if (layer) drawPoints(layer.screen, color, width, height);
    }
    drawAxes(context, rotation, 32, height - 30);
  }

  function drawPoints(screen, color, width, height) {
    const margin = pointRadiusPx + 1;
    context.beginPath();
    for (let offset = 0; offset < screen.length; offset += 3) {
      const x = screen[offset];
      const y = screen[offset + 1];
      if (!(x >= -margin && x <= width + margin && y >= -margin && y <= height + margin)) continue;
      context.moveTo(x + pointRadiusPx, y);
      context.arc(x, y, pointRadiusPx, 0, 2 * Math.PI);
    }
    context.lineWidth = 2;
    context.strokeStyle = '#182633';
    context.stroke();
    context.fillStyle = color;
    context.fill();
  }

  function drawPaths(color, width, matches) {
    context.beginPath();
    for (const { row, screen } of paths) {
      if (!matches(row)) continue;
      context.moveTo(screen[0], screen[1]);
      for (let offset = 3; offset < screen.length; offset += 3) {
        context.lineTo(screen[offset], screen[offset + 1]);
      }
    }
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke();
  }

  function pick(clientX, clientY) {
    if (needsProjection) {
      if (frame) cancelAnimationFrame(frame);
      draw();
    }
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = null;
    let bestDistance = pickRadiusPx ** 2;
    let bestDepth = -Infinity;
    for (const { row, screen } of paths) {
      if (!row.direction) continue;
      for (let offset = 3; offset < screen.length; offset += 3) {
        const dx = screen[offset] - screen[offset - 3];
        const dy = screen[offset + 1] - screen[offset - 2];
        const ax = x - screen[offset - 3];
        const ay = y - screen[offset - 2];
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared ? Math.max(0, Math.min(1, (ax * dx + ay * dy) / lengthSquared)) : 0;
        const distance = (ax - dx * t) ** 2 + (ay - dy * t) ** 2;
        const depth = screen[offset - 1] + (screen[offset + 2] - screen[offset - 1]) * t;
        if (distance < bestDistance || (distance === bestDistance && depth > bestDepth)) {
          best = row;
          bestDistance = distance;
          bestDepth = depth;
        }
      }
    }
    if (best) onPick(best);
  }

  function reset() {
    yaw = defaultYaw;
    pitch = defaultPitch;
    fitPoints();
  }

  function fitPoints() {
    bounds = pointLayers.size ? findBounds([...paths, ...pointLayers.values()]) : modelBounds;
    magnification = 1;
    schedule(true);
  }

  function setPointLayer(key, positions) {
    if (!positions.length) {
      pointLayers.delete(key);
      return;
    }
    const points = new Float64Array(positions.length * 3);
    positions.forEach((position, index) => points.set(position, index * 3));
    pointLayers.set(key, { points, screen: new Float64Array(points.length) });
  }

  function zoom(factor) {
    magnification = Math.max(0.25, Math.min(12, magnification * factor));
    schedule(true);
  }

  function clearPointer() {
    pointer = null;
    canvas.removeAttribute('data-dragging');
  }

  canvas.addEventListener('pointerdown', event => {
    if (pointer || !event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    if (!pointer.moved && Math.hypot(dx, dy) < 4) return;
    pointer.moved = true;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    canvas.setAttribute('data-dragging', '');
    yaw = (yaw + dx * 0.009) % (2 * Math.PI);
    pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch + dy * 0.009));
    schedule(true);
  });
  canvas.addEventListener('pointerup', event => {
    if (pointer?.id !== event.pointerId) return;
    const wasClick = !pointer.moved;
    clearPointer();
    if (wasClick) pick(event.clientX, event.clientY);
  });
  canvas.addEventListener('lostpointercapture', event => {
    if (pointer?.id === event.pointerId) clearPointer();
  });
  new ResizeObserver(() => schedule(true)).observe(canvas);

  return {
    setModel(rows) {
      clearPointer();
      selected = new Set();
      pointLayers.clear();
      paths = rows.filter(row => row.points?.length >= 6).map(row => ({
        row,
        points: row.points,
        screen: new Float64Array(row.points.length),
      }));
      modelBounds = findBounds(paths);
      reset();
    },
    setSelection(next) {
      selected = next;
      schedule();
    },
    setMeasurementPoints(positions) {
      setPointLayer('measurement', positions);
      schedule(true);
    },
    setCsvPoints({ valid, invalid }, fit) {
      setPointLayer('csv', valid);
      setPointLayer('invalid', invalid);
      if (fit) fitPoints();
      else schedule(true);
    },
    focusPoint(position) {
      bounds = { center: position, radius: modelBounds.radius };
      magnification = 1;
      schedule(true);
      canvas.scrollIntoView({ block: 'center' });
    },
    reset,
    zoom,
  };
}

function projectCoordinates(points, screen, { rotation, center: [cx, cy, cz], scale, x, y }) {
  for (let offset = 0; offset < points.length; offset += 3) {
    const [dx, dy, depth] = rotate(rotation, points[offset] - cx, points[offset + 1] - cy, points[offset + 2] - cz);
    screen[offset] = x + scale * dx;
    screen[offset + 1] = y - scale * dy;
    screen[offset + 2] = depth;
  }
}

function findBounds(paths) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const { points } of paths) {
    for (let offset = 0; offset < points.length; offset += 3) {
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis], points[offset + axis]);
        high[axis] = Math.max(high[axis], points[offset + axis]);
      }
    }
  }
  if (paths.length === 0) return { center: [0, 0, 0], radius: 1 };
  const center = low.map((value, axis) => value / 2 + high[axis] / 2);
  const radius = Math.hypot(...high.map((value, axis) => value / 2 - low[axis] / 2));
  return { center, radius: Math.max(1e-9, Math.min(Number.MAX_VALUE, radius)) };
}

function makeRotation(yaw, pitch) {
  return { cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch) };
}

function rotate({ cy, sy, cp, sp }, x, y, z) {
  const depth = sy * x + cy * y;
  return [cy * x - sy * y, cp * z - sp * depth, cp * depth + sp * z];
}

function drawAxes(context, rotation, x, y) {
  const axes = [
    ['X', 1, 0, 0, '#f5a6a5'],
    ['Y', 0, 1, 0, '#a6e4c9'],
    ['Z', 0, 0, 1, '#a8d2fb'],
  ];
  context.font = '10px system-ui';
  context.lineWidth = 1.25;
  for (const [name, ax, ay, az, color] of axes) {
    const [dx, dy] = rotate(rotation, ax, ay, az);
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + dx * 20, y - dy * 20);
    context.strokeStyle = color;
    context.stroke();
    context.fillStyle = color;
    context.fillText(name, x + dx * 26 - 3, y - dy * 26 + 3);
  }
}
