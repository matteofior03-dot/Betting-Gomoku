const $ = id => document.getElementById(id);
const API = '/api/intrecci/rooms';
const PAGE = '/giochi/intrecci';
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const board = $('board');
const cells = [];
let session, state;
const LETTERS = 'ABCDEFGHIJ';
let width = 0;
let height = 0;
let build = [];
let selected = null;
let paths = [];
let trail = null;
let busy = false;
let polling = false;
let offline = false;
let version = 0;
let clockOffset = 0;
let snapshot;

function put(id, text) {
  const element = $(id);
  if (element.textContent !== text) element.textContent = text;
}

function say(text, error = false) {
  put('notice', text);
  $('notice').dataset.error = error;
}

async function api(path, body, token) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function saveToken(code, token) {
  try {
    const key = `intrecci/${code}`;
    if (token === null) sessionStorage.removeItem(key);
    else if (token) sessionStorage.setItem(key, token);
    else return sessionStorage.getItem(key);
  } catch {
    // The current tab can still play using its in-memory token.
  }
  return null;
}

function apply({ now, ...next }) {
  clockOffset = now - Date.now();
  const serialized = JSON.stringify(next);
  if (serialized === snapshot) return false;
  const changedTurn = next.id !== state?.id || next.number !== state.number ||
    next.phase !== state.phase || next.moves !== state.moves;
  if (changedTurn) {
    build = [];
    selected = null;
    paths = [];
    trail = null;
  }
  state = next;
  snapshot = serialized;
  return true;
}

async function sync() {
  if (!session || busy || polling) return;
  const id = version;
  polling = true;
  try {
    const result = await api(`${API}/${session.code}/state`, null, session.token);
    if (id !== version) return;
    const wasOffline = offline;
    offline = false;
    if (wasOffline) say('');
    if (apply(result) || wasOffline) paint();
  } catch (error) {
    if (id !== version) return;
    if ([401, 404].includes(error.status)) {
      saveToken(session.code, null);
      session = state = snapshot = undefined;
      offline = false;
      say(error.message, true);
    } else {
      offline = true;
      say('Connessione interrotta. Tentativo di riconnessione…', true);
    }
    paint();
  } finally {
    polling = false;
  }
}

async function openRoom(join) {
  if (busy) return;
  const code = $('code').value.trim().toUpperCase();
  if (join && !CODE.test(code)) return say('Inserisci il codice di sei caratteri.', true);
  busy = true;
  version++;
  say('');
  paint();
  try {
    const result = await api(join ? `${API}/${code}/join` : API, { name: $('name').value });
    session = { code: result.state.code, token: result.token };
    saveToken(session.code, session.token);
    history.replaceState(null, '', `${PAGE}?stanza=${session.code}`);
    apply(result.state);
  } catch (error) {
    say(error.status ? error.message : 'Connessione non disponibile. Riprova.', true);
  } finally {
    busy = false;
    paint();
  }
}

async function act(type, fields) {
  if (busy || offline || !state) return;
  version++;
  busy = true;
  say('');
  paint();
  try {
    const data = { id: state.id, round: state.number, moves: state.moves, type, ...fields };
    apply(await api(`${API}/${session.code}/action`, data, session.token));
  } catch (error) {
    say(error.status ? error.message : 'Azione non confermata. Attendi la sincronizzazione.', true);
  } finally {
    busy = false;
    paint();
    sync();
  }
}

function counts() {
  const result = Object.fromEntries([...LETTERS].map(letter => [letter, 0]));
  for (const letter of state.board) if (letter) result[letter]++;
  return result;
}

const canAct = phase => state?.phase === phase && state.players.length === 2 &&
  state.turn === state.seat && !busy && !offline;

function makeBoard() {
  const columns = state?.width ?? 8;
  const rows = state?.height ?? 8;
  if (columns === width && rows === height) return;
  width = columns;
  height = rows;
  cells.length = 0;
  board.replaceChildren();
  board.classList.toggle('wide', width === 9);
  for (let index = 0; index < width * height; index++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.dataset.cell = index;
    cell.className = 'cell';
    cell.classList.toggle('alt', (Math.floor(index / width) + index % width) % 2 === 1);
    board.append(cell);
    cells.push(cell);
  }
}

function coordinate(cell) {
  return `${String.fromCharCode(65 + cell % width)}${Math.floor(cell / width) + 1}`;
}

function dot(letter) {
  const node = document.createElement('span');
  node.className = `dot c-${letter}`;
  node.textContent = letter;
  return node;
}

function direction(from, to) {
  switch (to - from) {
    case 1: return 'e';
    case -1: return 'w';
    case width: return 's';
    case -width: return 'n';
    default: return '';
  }
}

function paintBoard() {
  makeBoard();
  const drawing = canAct('proof');
  const editable = drawing || canAct('place');
  const blocked = new Set(state?.blocked);
  const traces = new Map();
  const twins = new Map();
  const draft = new Map(build.map(({cell,letter}) => [cell,letter]));
  const visiblePaths = state?.proof?.length ? state.proof : [...paths, ...(trail ? [trail] : [])];
  visiblePaths.forEach(({ letter, cells: steps }) => {
    steps.forEach((cell, index) => {
      const sides = ['hub'];
      if (index > 0) sides.push(direction(cell, steps[index - 1]));
      if (index + 1 < steps.length) sides.push(direction(cell, steps[index + 1]));
      if (!traces.has(cell)) traces.set(cell, []);
      traces.get(cell).push({ letter, sides });
    });
    if (state.board[steps.at(-1)] === null && steps !== trail?.cells) twins.set(steps.at(-1), letter);
  });
  board.classList.toggle('drawing', drawing);
  board.classList.toggle('shaped', blocked.size > 0);
  cells.forEach((button, cell) => {
    const outside = blocked.has(cell);
    button.classList.toggle('outside', outside);
    if (outside) {
      button.disabled = true;
      button.setAttribute('aria-hidden', 'true');
      button.replaceChildren();
      return;
    }
    button.removeAttribute('aria-hidden');
    const letter = state?.board[cell] ?? twins.get(cell) ?? draft.get(cell);
    const cellTraces = traces.get(cell) ?? [];
    const occupied = state?.board[cell];
    const conflict = cellTraces.length > 1 || Boolean(occupied && cellTraces.some(trace => trace.letter !== occupied));
    const label = [coordinate(cell), letter ?? 'libera', ...cellTraces.map(trace => `percorso ${trace.letter}`),
      conflict ? 'sovrapposizione' : ''].filter(Boolean).join(', ');
    button.setAttribute('aria-label', label);
    button.disabled = !editable || (!drawing && Boolean(state.board[cell]));
    button.classList.toggle('draft', draft.has(cell));
    button.classList.toggle('conflict', conflict);
    button.replaceChildren();
    for (const trace of cellTraces) {
      const line = document.createElement('span');
      line.className = `trace c-${trace.letter}`;
      for (const side of trace.sides) {
        const part = document.createElement('i');
        part.className = side;
        line.append(part);
      }
      button.append(line);
    }
    if (letter) button.append(dot(letter));
  });
}

function paintPalette() {
  const available = counts();
  $('palette').replaceChildren(...[...LETTERS].map(letter => {
    const button = document.createElement('button');
    button.type = 'button';
    const label = document.createElement('small');
    const inDraft = build.filter(tile => tile.letter === letter).length;
    const stock = state.stock[letter] - inDraft;
    const remaining = Math.min(stock, 2 - available[letter] - inDraft);
    label.textContent = stock === remaining ? stock : `${remaining}/${stock}`;
    button.append(dot(letter), label);
    button.setAttribute('aria-label', `${letter}, ${remaining} giocabili, ${stock} in scorta`);
    button.title = `${remaining} giocabili, ${stock} in scorta`;
    button.setAttribute('aria-pressed', String(letter === selected));
    button.disabled = !canAct('place') || remaining === 0 || build.length >= (state.opening ? 1 : 2);
    button.addEventListener('click', () => {
      selected = letter;
      paintPalette();
      $('palette').children[LETTERS.indexOf(letter)].focus();
    });
    return button;
  }));
}

function stepCell(cell) {
  if (state?.blocked.includes(cell)) return;
  if (canAct('place')) {
    const existing = build.findIndex(tile => tile.cell === cell);
    if (existing >= 0) {
      build.splice(existing, 1);
    } else if (selected && !state.board[cell] && build.length < (state.opening ? 1 : 2)) {
      const alreadyDrafted = build.filter(tile => tile.letter === selected).length;
      const remaining = Math.min(state.stock[selected], 2 - counts()[selected]) - alreadyDrafted;
      if (remaining <= 0) return;
      build.push({ cell, letter: selected });
      if (remaining === 1 || build.length === (state.opening ? 1 : 2)) selected = null;
    }
    paint();
    return;
  }

  if (!canAct('proof')) return;
  const letter = state.board[cell];
  if (!trail) {
    if (!letter || paths.some(path => path.letter === letter)) return;
    trail = { letter, cells: [cell] };
  } else {
    const last = trail.cells.at(-1);
    if (trail.cells.at(-2) === cell) {
      trail.cells.pop();
    } else if (isAdjacent(last, cell)) {
      trail.cells.push(cell);
      if (letter === trail.letter && cell !== trail.cells[0]) finishTrail();
    } else {
      return;
    }
  }
  say('');
  paint();
}

function isAdjacent(a, b) {
  return Math.abs(Math.floor(a / width) - Math.floor(b / width)) + Math.abs(a % width - b % width) === 1;
}

function finishTrail() {
  paths.push(trail);
  trail = null;
}

function canAddTwin() {
  return trail && trail.cells.length >= 2 && counts()[trail.letter] === 1;
}

function paint() {
  $('lobby').hidden = Boolean(state);
  $('game').hidden = !state;
  $('invite').hidden = !state;
  $('create').disabled = busy;
  $('join').querySelector('button:not([type])').disabled = busy;
  paintBoard();
  paintClock();
  if (!state) {
    put('room-label', 'SFIDA DI PERCORSI');
    put('round', 'Tabellone');
    return;
  }
  const { code, number, phase, seat, players, score, turn, winner, resetVotes, opening, last, reason } = state;
  const rival = 1 - seat;
  const both = players.length === 2;
  const placing = canAct('place');
  const drawing = canAct('proof');
  const required = opening ? 1 : 2;
  put('room-label', `STANZA ${code}`);
  put('round', `Round ${number} di 5 · ${width} × ${height}`);
  put('you', `${players[seat]} · ${score[seat]}`);
  put('rival', both ? `${players[rival]} · ${score[rival]}` : 'Posto libero');
  $('placement').hidden = !placing;
  $('drawing').hidden = !drawing;
  $('chooser').hidden = phase !== 'between' || winner === seat || busy || offline;
  $('reset').hidden = !both;
  $('reset').disabled = busy || offline;
  put('reset', resetVotes[seat] ? 'Annulla richiesta' : resetVotes[rival] ? 'Conferma reset' : 'Ricomincia partita');
  put('reset-status', resetVotes[seat] ? 'In attesa del rivale.' : '');
  if (placing) {
    paintPalette();
    $('challenge').hidden = last === null;
    $('place').disabled = build.length !== required;
    $('clear-tiles').disabled = !build.length;
  }
  if (drawing) {
    const requiredPaths = Object.values(counts()).filter(Boolean).length;
    const active = trail ? ` · ${trail.letter}: ${trail.cells.length} caselle` : '';
    put('proof-progress', `${paths.length}/${requiredPaths} percorsi completati${active}`);
    $('undo').disabled = !trail && !paths.length;
    $('erase').disabled = !trail && !paths.length;
    $('twin').disabled = !canAddTwin();
    $('proof').disabled = paths.length !== requiredPaths;
  }

  let title;
  let detail;
  if (!both) {
    title = 'Invita un avversario';
    detail = 'Condividi il link o il codice della stanza.';
  } else if (phase === 'place') {
    title = turn === seat ? 'Piazza le calamite' : `Tocca a ${players[turn]}`;
    detail = turn === seat ? (opening ? 'Scegli una lettera e piazzala su una casella libera.' :
      `Piazza due calamite, anche della stessa lettera. ${build.length}/2 pronte.`) : 'Il rivale sta preparando il suo turno.';
  } else if (phase === 'proof') {
    title = 'Dimostrazione';
    detail = turn === seat ? 'Parti da una calamita e prova il percorso sulle caselle adiacenti. Per una lettera sola, usa «Metti la gemella qui». La prova si controlla quando la invii.' :
      'Il rivale ha cinque minuti per inviare tutti i percorsi.';
  } else {
    title = winner === seat ? (phase === 'finished' ? 'Hai vinto la partita' : 'Hai vinto il round') : `Vince ${players[winner]}`;
    detail = ({
      proof:'Tutti i collegamenti sono validi.',
      surrender:'Chi doveva dimostrare i percorsi si è arreso.',
      'proof-time':'La dimostrazione non è arrivata in tempo.',
      'turn-time':'Il piazzamento non è arrivato in tempo.'
    })[reason];
    if (phase === 'between') detail += winner === seat ? ' Il rivale sceglie chi apre il prossimo round.' : ' Scegli chi apre il prossimo round.';
  }
  put('status', title);
  put('detail', detail);
}

function paintClock() {
  const clock = $('clock');
  clock.hidden = !state?.deadline;
  if (clock.hidden) return;
  const seconds = Math.max(0, Math.ceil((state.deadline - Date.now() - clockOffset) / 1000));
  put('clock', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
  clock.classList.toggle('low', seconds <= 20);
}

let drawingPointer = null;
board.addEventListener('pointerdown', event => {
  const cell = event.target.closest('[data-cell]');
  if (!cell || !canAct('proof') || event.button !== 0 || drawingPointer !== null) return;
  drawingPointer = event.pointerId;
  board.setPointerCapture(event.pointerId);
  stepCell(Number(cell.dataset.cell));
});
function drawToPointer(event) {
  if (event.pointerId !== drawingPointer) return;
  const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-cell]');
  if (!cell || !trail) return;
  const index = Number(cell.dataset.cell);
  const last = trail.cells.at(-1);
  if (index === last) return;
  const offset = directionAlongLine(last, index);
  if (!offset) return;
  for (let next = last + offset; trail; next += offset) {
    stepCell(next);
    if (next === index || trail?.cells.at(-1) !== next) break;
  }
}

function directionAlongLine(from, to) {
  if (Math.floor(from / width) === Math.floor(to / width)) return Math.sign(to - from);
  if (from % width === to % width) return Math.sign(to - from) * width;
  return 0;
}

board.addEventListener('pointermove', drawToPointer);
board.addEventListener('pointerup', event => {
  if (event.pointerId !== drawingPointer) return;
  drawToPointer(event);
  drawingPointer = null;
});
board.addEventListener('pointercancel', event => {
  if (event.pointerId === drawingPointer) drawingPointer = null;
});
board.addEventListener('lostpointercapture', event => {
  if (event.pointerId === drawingPointer) drawingPointer = null;
});
board.addEventListener('click', event => {
  const cell = event.target.closest('[data-cell]');
  if (cell && (event.detail === 0 || !canAct('proof'))) stepCell(Number(cell.dataset.cell));
});

$('create').addEventListener('click', () => openRoom(false));
$('join').addEventListener('submit', event => { event.preventDefault(); openRoom(true); });
$('rules').addEventListener('click', () => $('dialog').showModal());
$('invite').addEventListener('click', async () => {
  const url = new URL(PAGE, location.origin);
  url.searchParams.set('stanza', session.code);
  try {
    await navigator.clipboard.writeText(url.href);
    say('Link d’invito copiato.');
  } catch {
    window.prompt('Copia il link d’invito', url.href);
  }
});
$('place').addEventListener('click', () => act('place', { tiles: build }));
$('clear-tiles').addEventListener('click', () => { build = []; selected = null; paint(); });
$('challenge').addEventListener('click', () => act('challenge'));
$('undo').addEventListener('click', () => {
  if (trail) {
    trail.cells.pop();
    if (!trail.cells.length) trail = null;
  } else {
    trail = paths.pop();
    trail.cells.pop();
  }
  paint();
});
$('erase').addEventListener('click', () => { trail = null; paths = []; paint(); });
$('twin').addEventListener('click', () => { if (canAddTwin()) { finishTrail(); paint(); } });
$('proof').addEventListener('click', () => act('proof', { paths }));
$('surrender').addEventListener('click', () => {
  if (canAct('proof') && window.confirm('Arrenderti assegna il punto del round al rivale. Confermi?')) act('surrender');
});
$('first-me').addEventListener('click', () => act('next', { starter: state.seat }));
$('first-rival').addEventListener('click', () => act('next', { starter: 1 - state.seat }));
$('reset').addEventListener('click', () => act('reset', { vote: !state.resetVotes[state.seat] }));

const initialCode = new URLSearchParams(location.search).get('stanza')?.toUpperCase();
if (CODE.test(initialCode ?? '')) {
  $('code').value = initialCode;
  const token = saveToken(initialCode);
  if (token) session = { code: initialCode, token };
}
paint();
sync();
setInterval(sync, 900);
setInterval(paintClock, 200);
