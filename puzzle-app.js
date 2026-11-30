import {
  TABLE, MAX_AXIS_TILT, bounds, centeredPosition, contains, inspectFigure, normalizeAngle,
  rotatePiece, snapPose, translate, validAngles
} from './geometria.js';

const $ = id => document.getElementById(id);
const PAGE = '/giochi/puzzle';
const API = '/api/puzzle/rooms';
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const palette = {
  viola: ['#bc9bfa', '#ebdaff'],
  verde: ['#73d9be', '#c9ffed'],
  ambra: ['#efb667', '#ffe2ae']
};
const canvas = $('table');
$('axis-tolerance').textContent = `La figura può essere inclinata fino a ${MAX_AXIS_TILT}° rispetto alla verticale.`;
const context = canvas.getContext('2d');
const boardHeight = TABLE.height + TABLE.trayHeight;
const arrow = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

let session;
let state;
let snapshot;
let active = 0;
let workspaces = [];
let drag;
let wheel;
let pending = false;
let polling = false;
let requestVersion = 0;
let controlsKey;
let axisUntil = 0;
let axisTimer;
let clockOffset = 0;

const puzzle = () => state?.puzzles[active];
const workspace = () => workspaces[active];
const locked = () => !state?.started || Boolean(state.solved[active] || state.surrendered[active] || state.result);

function message(id, text = '', error = false) {
  $(id).textContent = text;
  $(id).dataset.error = error;
}

function storage(key, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(key);
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // The current tab still works if browser storage is unavailable.
  }
  return null;
}

async function api(path, payload, token) {
  const headers = {};
  if (payload) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path, {
    method: payload ? 'POST' : 'GET', headers,
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function storageKey() {
  return `puzzle/${state.id}/${state.seat}/layout`;
}

function apply({ now, ...next }) {
  clockOffset = now - performance.now();
  if (next.started) paintClock(next);
  const serialized = JSON.stringify(next);
  if (serialized === snapshot) return;
  const previous = state;
  state = next;
  snapshot = serialized;
  if (state.started && (!previous?.started || previous.id !== state.id)) {
    let saved;
    try { saved = JSON.parse(storage(storageKey())); } catch { saved = null; }
    active = Number.isInteger(saved?.active) && saved.active >= 0 && saved.active < state.puzzles.length ? saved.active : 0;
    workspaces = state.puzzles.map(({ pieces }, index) => ({
      positions: pieces.map((_, part) => {
        const position = saved?.layouts?.[index]?.[part];
        return Array.isArray(position) && position.length === 2 && position.every(Number.isFinite) ? position : null;
      }),
      angles: validAngles(saved?.angles?.[index], pieces.length) ? saved.angles[index] : pieces.map(() => 0),
      history: [], selected: null
    }));
    message('feedback');
  }
  if (state.solved[active] && previous?.started && !previous.solved[active]) {
    axisUntil = performance.now() + 2200;
    clearTimeout(axisTimer);
    axisTimer = setTimeout(draw, 2250);
    message('feedback', 'Figura speculare completata.');
  }
  if (locked()) {
    drag = undefined;
    clearTimeout(wheel?.timer);
    wheel = undefined;
    canvas.classList.remove('dragging');
  }
  paint();
}

function persist() {
  storage(storageKey(), JSON.stringify({
    active, layouts: workspaces.map(work => work.positions), angles: workspaces.map(work => work.angles)
  }));
}

async function sync() {
  if (!session || pending || polling) return;
  polling = true;
  const version = requestVersion;
  try {
    const next = await api(`${API}/${session.code}/state`, null, session.token);
    if (version !== requestVersion) return;
    if ($('notice').dataset.offline === 'true') {
      $('notice').dataset.offline = false;
      message('notice');
    }
    apply(next);
  } catch (error) {
    if (version !== requestVersion) return;
    if ([401, 404].includes(error.status)) {
      storage(`puzzle/${session.code}`, null);
      session = state = snapshot = undefined;
      message('notice', error.message, true);
      paint();
    } else {
      $('notice').dataset.offline = true;
      message('notice', 'Connessione interrotta. Riconnessione in corso…', true);
    }
  } finally {
    polling = false;
  }
}

async function enter(join) {
  if (pending) return;
  const code = $('code').value.trim().toUpperCase();
  if (join && !CODE.test(code)) return message('notice', 'Inserisci il codice di sei caratteri.', true);
  pending = true;
  requestVersion++;
  message('notice');
  paint();
  try {
    const result = await api(join ? `${API}/${code}/join` : API, {
      name: $('name').value, capacity: Number($('capacity').value)
    });
    session = { code: result.state.code, token: result.token };
    storage(`puzzle/${session.code}`, session.token);
    history.replaceState(null, '', `${PAGE}?stanza=${session.code}`);
    apply(result.state);
  } catch (error) {
    message('notice', error.status ? error.message : 'Connessione non disponibile. Riprova.', true);
  } finally {
    pending = false;
    paint();
  }
}

async function send(type, fields = {}) {
  if (!session || pending) return;
  pending = true;
  requestVersion++;
  updateControls();
  try {
    apply(await api(`${API}/${session.code}/action`, { id: state.id, type, ...fields }, session.token));
  } catch (error) {
    message(type === 'start' ? 'notice' : 'feedback',
      error.status ? error.message : 'Azione non confermata. Riprova.', true);
  } finally {
    pending = false;
    paint();
    sync();
  }
}

function list(id, renderRight) {
  $(id).replaceChildren(...state.players.map((entry, seat) => {
    const li = document.createElement('li');
    const player = document.createElement('span');
    const detail = document.createElement('span');
    player.textContent = seat === state.seat ? 'Tu' : entry.name;
    detail.textContent = renderRight(seat, entry);
    li.append(player, detail);
    return li;
  }));
}

function setColor(index) {
  if (drag || pending || active === index) return;
  flushWheel();
  if (pending) return;
  active = index;
  axisUntil = 0;
  message('feedback');
  persist();
  paint();
}

function renderPuzzleControls() {
  const key = `${state.id}/${active}`;
  if (key !== controlsKey) {
    controlsKey = key;
    $('piece-controls').replaceChildren(...puzzle().pieces.map((_, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `Pezzo ${i + 1}`;
      button.addEventListener('focus', () => select(i));
      button.addEventListener('click', () => select(i));
      button.addEventListener('keydown', event => keyboardMove(event, i));
      return button;
    }));
  }
  if (!$('colors').children.length) {
    $('colors').replaceChildren(...state.puzzles.map(({ color }, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `color-tab ${color}`;
      const swatch = document.createElement('i');
      swatch.className = 'swatch';
      swatch.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = color[0].toUpperCase() + color.slice(1);
      const done = document.createElement('span');
      done.setAttribute('aria-hidden', 'true');
      button.append(swatch, label, done);
      button.addEventListener('click', () => setColor(index));
      return button;
    }));
  }
  for (const [index, button] of Array.from($('colors').children).entries()) {
    button.setAttribute('aria-pressed', String(index === active));
    button.lastElementChild.textContent = state.solved[index] ? '✓' : state.surrendered[index] ? '–' : '';
    const label = button.children[1].textContent;
    const status = state.solved[index] ? ', completato' : state.surrendered[index] ? ', abbandonato' : '';
    button.setAttribute('aria-label', label + status);
    button.disabled = pending;
  }
}

function updateControls() {
  $('start').disabled = pending || (state?.players.length ?? 0) < 2;
  $('create').disabled = $('join').disabled = pending;
  if (!puzzle()) return;
  const work = workspace();
  const disabled = locked() || pending;
  $('rotate-left').disabled = $('rotate-right').disabled = disabled || work.selected === null;
  $('clear').disabled = disabled || !work.positions.some(Boolean);
  $('undo').disabled = disabled || !work.history.length;
  $('verify').disabled = disabled || !work.positions.every(Boolean);
  $('surrender').disabled = disabled;
  for (const [index, button] of Array.from($('piece-controls').children).entries()) {
    button.disabled = disabled;
    button.setAttribute('aria-pressed', String(index === work.selected));
  }
  const count = (state.solved[active]?.positions ?? work.positions).filter(Boolean).length;
  $('count').textContent = state.surrendered[active] ? 'Figura abbandonata' : `${count} / ${work.positions.length} sul tavolo`;
  $('tray-label').textContent = count === work.positions.length ? 'Vassoio' : 'Pezzi da posizionare';
}

function formatTime(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function paintClock(next = state) {
  if (!next?.started) return;
  const remaining = Math.max(0, Math.ceil((next.endsAt - performance.now() - clockOffset) / 1000));
  const timer = $('timer');
  const label = formatTime(remaining);
  if (timer.textContent !== label) timer.textContent = label;
}

function paint() {
  $('entry').hidden = Boolean(state);
  $('lobby').hidden = !state || state.started;
  $('game').hidden = !state?.started;
  $('room').hidden = !state;
  if (state) $('room').textContent = `Stanza ${state.code} · ${state.players.length}/${state.capacity}`;
  if (state && !state.started) {
    $('start').hidden = state.seat !== 0 || Boolean(state.countdown);
    $('waiting').textContent = state.countdown ? `Si parte tra ${state.countdown}…` : state.players.length < 2
      ? 'In attesa di un altro giocatore.'
      : state.seat === 0 ? 'Puoi iniziare oppure aspettare altri partecipanti.' : 'In attesa che chi ha creato la stanza avvii la partita.';
    list('members', seat => seat === 0 ? 'Organizzatore' : '');
  }
  if (state?.started) {
    renderPuzzleControls();
    const result = state.result;
    $('clock').hidden = Boolean(result);
    paintClock();
    list('scores', (_, { count, elapsed }) => {
      const points = `${count} su 3`;
      if (elapsed === null) return points;
      const milliseconds = String(elapsed % 1000).padStart(3, '0');
      return `${points} · ${formatTime(Math.floor(elapsed / 1000))},${milliseconds}`;
    });
    $('result').hidden = $('again').hidden = !result;
    if (result) {
      const { winner, reason } = result;
      const outcome = winner === null ? 'Pareggio.' : winner === state.seat ? 'Hai vinto!' : `Vince ${state.players[winner].name}.`;
      $('result').textContent = reason === 'time' ? `Tempo scaduto. ${outcome}` : outcome;
    }
    draw();
  }
  updateControls();
}

function trayPosition(piece, i) {
  const [, , width, height] = bounds(piece);
  const slot = TABLE.width / puzzle().pieces.length;
  return [Math.round(slot * (i + .5) - width / 2), TABLE.height + 29 + Math.floor((TABLE.trayHeight - 34 - height) / 2)];
}

function temporaryPose(i) {
  if (drag?.index === i) return drag;
  if (wheel?.index === i) return wheel;
}

function orientedPiece(i, angle = (state.solved[active]?.angles ?? workspace().angles)[i]) {
  return rotatePiece(puzzle().pieces[i], angle);
}

function angleShown(i) {
  return temporaryPose(i)?.angle ?? (state.solved[active]?.angles ?? workspace().angles)[i];
}

function displayed(i) {
  return temporaryPose(i)?.position ??
    (state.solved[active]?.positions ?? workspace().positions)[i] ?? trayPosition(orientedPiece(i, angleShown(i)), i);
}

function path(polygon) {
  context.beginPath();
  polygon.forEach(([x, y], i) => i ? context.lineTo(x, y) : context.moveTo(x, y));
  context.closePath();
}

function draw() {
  if (!puzzle()) return;
  const box = canvas.getBoundingClientRect();
  if (!box.width) return;
  const width = Math.round(box.width * (devicePixelRatio || 1));
  const height = Math.round(box.height * (devicePixelRatio || 1));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.setTransform(width / TABLE.width, 0, 0, height / boardHeight, 0, 0);
  context.fillStyle = '#1a202d';
  context.fillRect(0, 0, TABLE.width, TABLE.height);
  context.fillStyle = '#414b63';
  for (let x = 12; x < TABLE.width; x += 16) {
    for (let y = 12; y < TABLE.height; y += 16) context.fillRect(x, y, 1.3, 1.3);
  }
  context.fillStyle = '#151b26';
  context.fillRect(0, TABLE.height, TABLE.width, TABLE.trayHeight);
  context.fillStyle = '#354056';
  context.fillRect(0, TABLE.height, TABLE.width, 1);
  const { color, pieces } = puzzle();
  const selected = drag?.index ?? wheel?.index ?? workspace().selected;
  const order = pieces.map((_, i) => i).sort((a, b) => Number(a === selected) - Number(b === selected));
  for (const i of order) {
    path(translate(orientedPiece(i, angleShown(i)), displayed(i)));
    context.save();
    context.fillStyle = palette[color][0];
    context.shadowColor = '#080a11bb';
    context.shadowOffsetY = drag?.index === i ? 6 : 2;
    context.shadowBlur = drag?.index === i ? 9 : 3;
    context.fill();
    context.restore();
    context.strokeStyle = palette[color][1];
    context.lineWidth = i === selected && !locked() ? 2.6 : 1;
    context.lineJoin = 'round';
    context.stroke();
  }
  const solved = state.solved[active];
  if (solved && performance.now() < axisUntil) {
    const polygons = pieces.flatMap((_, i) => translate(orientedPiece(i), solved.positions[i]));
    const [, top, , bottom] = bounds(polygons);
    const [start, end] = solved.axisLine ?? [[solved.axis, top - 24], [solved.axis, bottom + 24]];
    context.save();
    context.beginPath();
    context.rect(0, 0, TABLE.width, TABLE.height);
    context.clip();
    context.beginPath();
    context.moveTo(...start);
    context.lineTo(...end);
    context.strokeStyle = '#fff0ca';
    context.lineWidth = 2;
    context.setLineDash([5, 4]);
    context.stroke();
    context.restore();
  }
}

function select(index) {
  if (locked()) return;
  workspace().selected = index;
  updateControls();
  draw();
}

function record(positions, angles = workspace().angles) {
  const work = workspace();
  if (JSON.stringify([positions, angles]) === JSON.stringify([work.positions, work.angles])) return;
  work.history.push({ positions: work.positions, angles: work.angles });
  if (work.history.length > 100) work.history.shift();
  work.positions = positions;
  work.angles = angles;
  message('feedback');
  persist();
  updateControls();
  draw();
}

function clampPosition(shape, position) {
  const [, , width, height] = bounds(shape);
  return [Math.max(0, Math.min(TABLE.width - width, position[0])),
    Math.max(0, Math.min(TABLE.height - height, position[1]))];
}

function commitMove(index, position, snap, angle = workspace().angles[index]) {
  const work = workspace();
  const piece = puzzle().pieces[index];
  let shape = rotatePiece(piece, angle);
  if (position && snap && $('magnet').checked) {
    position = clampPosition(shape, position);
    const neighbours = puzzle().pieces.flatMap((_, i) =>
      i === index || !work.positions[i] ? [] : [translate(orientedPiece(i), work.positions[i])]);
    const radius = Math.max(3, Math.min(12, 7 * TABLE.width / canvas.clientWidth));
    ({ position, angle } = snapPose(piece, angle, position, neighbours, radius));
    shape = rotatePiece(piece, angle);
  }
  const positions = work.positions.map((existing, i) =>
    i === index ? position && clampPosition(shape, position) : existing);
  const angles = work.angles.map((existing, i) => i === index ? angle : existing);
  record(positions, angles);
  if (positions.every(Boolean) && !inspectFigure(puzzle().pieces, positions, angles).error) verify();
}

function verify() {
  if (locked() || pending || drag) return;
  if (wheel) {
    flushWheel();
    if (pending || locked()) return;
  }
  const { positions, angles } = workspace();
  const verdict = inspectFigure(puzzle().pieces, positions, angles);
  if (verdict.error) return message('feedback', verdict.error, true);
  send('solve', { index: active, positions, angles });
}

function rotateSelected(delta) {
  if (locked() || pending || drag) return;
  flushWheel();
  if (pending) return;
  const work = workspace();
  const i = work.selected;
  if (i === null) return;
  const angle = normalizeAngle(work.angles[i] + delta);
  const position = work.positions[i] &&
    centeredPosition(orientedPiece(i), orientedPiece(i, angle), work.positions[i]);
  commitMove(i, position, false, angle);
}

function keyboardMove(event, index) {
  if (locked() || pending || drag) return;
  if (wheel) flushWheel();
  if (pending) return;
  const direction = arrow[event.key];
  if ((event.key === 'Enter' || event.key === ' ') && !workspace().positions[index]) {
    event.preventDefault();
    const [, , width, height] = bounds(orientedPiece(index));
    return commitMove(index, [(TABLE.width - width) / 2, (TABLE.height - height) / 2], false);
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    return commitMove(index, null, false);
  }
  if (!direction) return;
  event.preventDefault();
  const [, , width, height] = bounds(orientedPiece(index));
  const origin = workspace().positions[index] ?? [(TABLE.width - width) / 2, (TABLE.height - height) / 2];
  commitMove(index, origin.map((value, i) => value + direction[i] * (event.shiftKey ? 10 : 1)), false);
}

function point(event) {
  const box = canvas.getBoundingClientRect();
  return [(event.clientX - box.left) * TABLE.width / box.width, (event.clientY - box.top) * boardHeight / box.height];
}

function pieceAt(cursor) {
  const indices = puzzle().pieces.map((_, i) => i);
  const selected = workspace().selected;
  if (selected !== null) indices.push(selected);
  return indices.reverse().find(i => contains(translate(orientedPiece(i, angleShown(i)), displayed(i)), cursor));
}

function repositionPose(pose, angle) {
  const oldShape = orientedPiece(pose.index, pose.angle);
  const shape = orientedPiece(pose.index, angle);
  pose.position = centeredPosition(oldShape, shape, pose.position);
  pose.angle = angle;
}

function headingBetween(points) {
  const [[x, y], [u, v]] = [...points.values()];
  return Math.hypot(u - x, v - y) < 8 ? null : Math.atan2(v - y, u - x) * 180 / Math.PI;
}

canvas.addEventListener('pointerdown', event => {
  if (locked() || pending || event.button !== 0) return;
  const cursor = point(event);
  if (drag) {
    if (drag.pointerType === 'touch' && event.pointerType === 'touch' && drag.points.size < 2) {
      drag.points.set(event.pointerId, cursor);
      drag.heading = headingBetween(drag.points);
      canvas.setPointerCapture(event.pointerId);
    }
    return;
  }
  flushWheel();
  if (pending || locked()) return;
  const index = pieceAt(cursor);
  if (index === undefined) return;
  const position = displayed(index);
  drag = {
    index, position, angle: angleShown(index), pointerType: event.pointerType,
    points: new Map([[event.pointerId, cursor]]), heading: null, moved: false, rotated: false,
    offset: cursor.map((value, i) => value - position[i])
  };
  canvas.setPointerCapture(event.pointerId);
  select(index);
  canvas.classList.add('dragging');
});

function movePointer(id, cursor) {
  const last = drag.points.get(id);
  drag.points.set(id, cursor);
  if (drag.points.size === 2) {
    const heading = headingBetween(drag.points);
    if (heading !== null && drag.heading !== null) {
      const delta = normalizeAngle(heading - drag.heading + 180) - 180;
      if (Math.abs(delta) > 1e-6) {
        repositionPose(drag, normalizeAngle(drag.angle + delta));
        drag.rotated = true;
      }
    }
    drag.heading = heading;
    drag.position = drag.position.map((value, i) => value + (cursor[i] - last[i]) / 2);
  } else {
    const target = cursor.map((value, i) => value - drag.offset[i]);
    if (drag.moved || Math.hypot(target[0] - drag.position[0], target[1] - drag.position[1]) >= 2 * TABLE.width / canvas.clientWidth) {
      drag.position = target;
      drag.moved = true;
    }
  }
}

canvas.addEventListener('pointermove', event => {
  if (!drag?.points.has(event.pointerId)) return;
  movePointer(event.pointerId, point(event));
  draw();
});

function finishDrag(event, cancelled) {
  if (!drag?.points.has(event.pointerId)) return;
  if (!cancelled) movePointer(event.pointerId, point(event));
  drag.points.delete(event.pointerId);
  if (drag.points.size && !cancelled) {
    const [remaining] = drag.points.values();
    drag.offset = remaining.map((value, i) => value - drag.position[i]);
    drag.heading = null;
    return;
  }
  const { index, angle, position, moved, rotated } = drag;
  drag = undefined;
  canvas.classList.remove('dragging');
  if (!cancelled && !locked() && !pending && (moved || rotated)) {
    const shape = orientedPiece(index, angle);
    const [, , width, height] = bounds(shape);
    const centerX = position[0] + width / 2;
    const centerY = position[1] + height / 2;
    if (centerX >= 0 && centerX <= TABLE.width && centerY >= 0 && centerY < boardHeight) {
      commitMove(index, centerY < TABLE.height ? position : null, true, angle);
    }
  }
  draw();
}

function flushWheel() {
  if (!wheel) return;
  const { timer, index, angle, position, onBoard } = wheel;
  clearTimeout(timer);
  wheel = undefined;
  if (!locked() && !pending) commitMove(index, onBoard ? position : null, false, angle);
}

canvas.addEventListener('wheel', event => {
  if (locked() || pending || event.ctrlKey || !event.deltaY) return;
  const cursor = point(event);
  const index = drag?.index ?? wheel?.index ?? pieceAt(cursor);
  if (index === undefined || drag?.pointerType === 'touch') return;
  event.preventDefault();
  const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 160 : 1;
  const delta = Math.max(-18, Math.min(18, event.deltaY * scale * .06));
  if (drag) {
    repositionPose(drag, normalizeAngle(drag.angle + delta));
    const [anchor] = drag.points.values();
    drag.offset = anchor.map((value, i) => value - drag.position[i]);
    drag.rotated = true;
  } else {
    wheel ??= {
      index, angle: angleShown(index), position: displayed(index),
      onBoard: Boolean(workspace().positions[index])
    };
    repositionPose(wheel, normalizeAngle(wheel.angle + delta));
    if (!wheel.onBoard) wheel.position = trayPosition(orientedPiece(index, wheel.angle), index);
    clearTimeout(wheel.timer);
    wheel.timer = setTimeout(flushWheel, 180);
    select(index);
  }
  draw();
}, { passive: false });

canvas.addEventListener('pointerup', event => finishDrag(event, false));
canvas.addEventListener('pointercancel', event => finishDrag(event, true));
canvas.addEventListener('lostpointercapture', event => finishDrag(event, true));
new ResizeObserver(draw).observe(canvas);

$('entry').addEventListener('submit', event => { event.preventDefault(); enter(true); });
$('create').addEventListener('click', () => enter(false));
$('start').addEventListener('click', () => send('start'));
$('invite').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(new URL(`${PAGE}?stanza=${session.code}`, location.href).href);
    message('notice', 'Link d’invito copiato.');
  } catch {
    message('notice', `Condividi il codice della stanza ${session.code}.`);
  }
});
$('rotate-left').addEventListener('click', () => rotateSelected(-1));
$('rotate-right').addEventListener('click', () => rotateSelected(1));
document.addEventListener('keydown', event => {
  if (event.key.toLowerCase() !== 'r' || event.ctrlKey || event.metaKey || event.altKey ||
      event.target.closest('input, select, textarea') || locked()) return;
  event.preventDefault();
  rotateSelected(event.shiftKey ? -1 : 1);
});
$('undo').addEventListener('click', () => {
  if (drag) return;
  flushWheel();
  const work = workspace();
  if (pending || !work.history.length) return;
  ({ positions: work.positions, angles: work.angles } = work.history.pop());
  persist();
  message('feedback');
  updateControls();
  draw();
});
$('clear').addEventListener('click', () => {
  if (drag) return;
  flushWheel();
  if (!pending) record(workspace().positions.map(() => null));
});
$('verify').addEventListener('click', verify);
$('surrender').addEventListener('click', async () => {
  if (locked() || pending || drag) return;
  flushWheel();
  if (locked() || pending) return;
  const index = active;
  const color = puzzle().color;
  if (!window.confirm(`Ti arrendi sulla figura ${color}? In questa partita non potrai più risolverla.`)) return;
  await send('surrender', { index });
  if (!state?.surrendered[index]) return;
  const next = state.puzzles.findIndex((_, i) => !state.solved[i] && !state.surrendered[i]);
  if (!state.result && next >= 0) setColor(next);
  message('feedback', `Figura ${color} abbandonata.`);
});
$('magnet').checked = storage('puzzle/magnet') !== 'off';
$('magnet').addEventListener('change', () => storage('puzzle/magnet', $('magnet').checked ? 'on' : 'off'));

const roomCode = new URL(location.href).searchParams.get('stanza')?.toUpperCase();
if (CODE.test(roomCode ?? '')) {
  $('code').value = roomCode;
  const token = storage(`puzzle/${roomCode}`);
  if (token) {
    session = { code: roomCode, token };
    sync();
  }
}
setInterval(sync, 650);
setInterval(paintClock, 250);
paint();
