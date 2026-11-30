import { TABLE, bounds, contains, inspectFigure, snapPosition, translate } from './geometria.js';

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
const context = canvas.getContext('2d');
const boardHeight = TABLE.height + TABLE.trayHeight;
const arrow = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

let session;
let state;
let snapshot;
let active = 0;
let workspaces = [];
let drag;
let pending = false;
let polling = false;
let requestVersion = 0;
let controlsKey;
let axisUntil = 0;
let axisTimer;

const puzzle = () => state?.puzzles[active];
const workspace = () => workspaces[active];
const locked = () => !state?.started || Boolean(state.solved[active]) || state.winner !== null;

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

function apply(next) {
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
        return Array.isArray(position) && position.length === 2 && position.every(Number.isInteger) ? position : null;
      }),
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
    canvas.classList.remove('dragging');
  }
  paint();
}

function persist() {
  storage(storageKey(), JSON.stringify({ active, layouts: workspaces.map(work => work.positions) }));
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
    message(type === 'solve' ? 'feedback' : 'notice',
      error.status ? error.message : 'Azione non confermata. Riprova.', true);
  } finally {
    pending = false;
    paint();
    sync();
  }
}

function list(id, renderRight) {
  $(id).replaceChildren(...state.players.map(({ name, count }, seat) => {
    const li = document.createElement('li');
    const player = document.createElement('span');
    const detail = document.createElement('span');
    player.textContent = seat === state.seat ? 'Tu' : name;
    detail.textContent = renderRight?.(seat, count) ?? '';
    li.append(player, detail);
    return li;
  }));
}

function setColor(index) {
  if (drag || pending || active === index) return;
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
    button.lastElementChild.textContent = state.solved[index] ? '✓' : '';
    const label = button.children[1].textContent;
    button.setAttribute('aria-label', state.solved[index] ? `${label}, completato` : label);
    button.disabled = pending;
  }
}

function updateControls() {
  $('start').disabled = pending || (state?.players.length ?? 0) < 2;
  $('create').disabled = $('join').disabled = pending;
  if (!puzzle()) return;
  const work = workspace();
  const disabled = locked() || pending;
  $('clear').disabled = disabled || !work.positions.some(Boolean);
  $('undo').disabled = disabled || !work.history.length;
  $('verify').disabled = disabled || !work.positions.every(Boolean);
  for (const [index, button] of Array.from($('piece-controls').children).entries()) {
    button.disabled = disabled;
    button.setAttribute('aria-pressed', String(index === work.selected));
  }
  const count = (state.solved[active]?.positions ?? work.positions).filter(Boolean).length;
  $('count').textContent = `${count} / ${work.positions.length} sul tavolo`;
  $('tray-label').textContent = count === work.positions.length ? 'Vassoio' : 'Pezzi da posizionare';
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
    list('scores', (_, count) => `${count} su 3`);
    $('result').hidden = state.winner === null;
    $('again').hidden = state.winner === null;
    if (state.winner !== null) {
      $('result').textContent = state.winner === state.seat ? 'Hai vinto!' : `Vince ${state.players[state.winner].name}.`;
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

function displayed(i) {
  const piece = puzzle().pieces[i];
  if (drag?.index === i) return drag.position;
  return (state.solved[active]?.positions ?? workspace().positions)[i] ?? trayPosition(piece, i);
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
  const selected = drag?.index ?? workspace().selected;
  const order = pieces.map((_, i) => i).sort((a, b) => Number(a === selected) - Number(b === selected));
  for (const i of order) {
    path(translate(pieces[i], displayed(i)));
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
    const polygons = pieces.flatMap((piece, i) => translate(piece, solved.positions[i]));
    const [, top, , bottom] = bounds(polygons);
    context.beginPath();
    context.moveTo(solved.axis, Math.max(0, top - 24));
    context.lineTo(solved.axis, Math.min(TABLE.height, bottom + 24));
    context.strokeStyle = '#fff0ca';
    context.lineWidth = 2;
    context.setLineDash([5, 4]);
    context.stroke();
    context.setLineDash([]);
  }
}

function select(index) {
  if (locked()) return;
  workspace().selected = index;
  updateControls();
  draw();
}

function record(positions) {
  const work = workspace();
  if (JSON.stringify(positions) === JSON.stringify(work.positions)) return;
  work.history.push(work.positions);
  if (work.history.length > 100) work.history.shift();
  work.positions = positions;
  message('feedback');
  persist();
  updateControls();
  draw();
}

function commitMove(index, position, snap) {
  const work = workspace();
  const piece = puzzle().pieces[index];
  if (position) {
    const [, , width, height] = bounds(piece);
    position = [Math.max(0, Math.min(TABLE.width - width, Math.round(position[0]))),
      Math.max(0, Math.min(TABLE.height - height, Math.round(position[1])))];
    if (snap && $('magnet').checked) {
      const neighbours = puzzle().pieces.flatMap((shape, i) =>
        i === index || !work.positions[i] ? [] : [translate(shape, work.positions[i])]);
      const radius = Math.max(3, Math.min(12, 7 * TABLE.width / canvas.clientWidth));
      position = snapPosition(piece, position, neighbours, radius);
    }
  }
  const positions = work.positions.map((existing, i) => i === index ? position : existing);
  record(positions);
  if (positions.every(Boolean) && !inspectFigure(puzzle().pieces, positions).error) verify();
}

function verify() {
  if (locked() || pending) return;
  const positions = workspace().positions;
  const verdict = inspectFigure(puzzle().pieces, positions);
  if (verdict.error) return message('feedback', verdict.error, true);
  send('solve', { index: active, positions });
}

function keyboardMove(event, index) {
  if (locked() || pending || drag) return;
  const direction = arrow[event.key];
  if ((event.key === 'Enter' || event.key === ' ') && !workspace().positions[index]) {
    event.preventDefault();
    const [, , width, height] = bounds(puzzle().pieces[index]);
    return commitMove(index, [(TABLE.width - width) / 2, (TABLE.height - height) / 2], false);
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    return commitMove(index, null, false);
  }
  if (!direction) return;
  event.preventDefault();
  const [, , width, height] = bounds(puzzle().pieces[index]);
  const origin = workspace().positions[index] ?? [(TABLE.width - width) / 2, (TABLE.height - height) / 2];
  commitMove(index, origin.map((value, i) => value + direction[i] * (event.shiftKey ? 10 : 1)), false);
}

function point(event) {
  const box = canvas.getBoundingClientRect();
  return [(event.clientX - box.left) * TABLE.width / box.width, (event.clientY - box.top) * boardHeight / box.height];
}

canvas.addEventListener('pointerdown', event => {
  if (locked() || pending || drag || event.button !== 0) return;
  const cursor = point(event);
  const indices = puzzle().pieces.map((_, i) => i);
  const selected = workspace().selected;
  if (selected !== null) indices.push(selected);
  const index = indices.reverse().find(i => contains(translate(puzzle().pieces[i], displayed(i)), cursor));
  if (index === undefined) return;
  const position = displayed(index);
  drag = {
    id: event.pointerId, index, position, offset: cursor.map((value, i) => value - position[i]),
    start: [event.clientX, event.clientY]
  };
  canvas.setPointerCapture(event.pointerId);
  select(index);
  canvas.classList.add('dragging');
});

canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  drag.position = point(event).map((value, i) => value - drag.offset[i]);
  draw();
});

function finishDrag(event, cancelled) {
  if (drag?.id !== event.pointerId) return;
  const { index, offset, start } = drag;
  drag = undefined;
  canvas.classList.remove('dragging');
  if (!cancelled && !locked() && !pending && Math.hypot(event.clientX - start[0], event.clientY - start[1]) >= 2) {
    const cursor = point(event);
    if (cursor[1] >= 0 && cursor[1] < boardHeight && cursor[0] >= 0 && cursor[0] <= TABLE.width) {
      commitMove(index, cursor[1] < TABLE.height ? cursor.map((value, i) => value - offset[i]) : null, true);
    }
  }
  draw();
}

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
$('undo').addEventListener('click', () => {
  const work = workspace();
  work.positions = work.history.pop();
  persist();
  message('feedback');
  updateControls();
  draw();
});
$('clear').addEventListener('click', () => record(workspace().positions.map(() => null)));
$('verify').addEventListener('click', verify);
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
paint();
