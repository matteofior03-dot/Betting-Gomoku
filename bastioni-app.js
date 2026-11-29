import { CARDS, WIDTH, HEIGHT, HOMES, cardOffsets } from './cartes.js';

const $ = id => document.getElementById(id);
const API = '/api/bastioni/rooms';
const PAGE = '/giochi/bastioni';
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const SIDES = ['Ambra', 'Giada'];
const board = $('board');
const cells = [];
let session, state;
let order = [];
let selected = null;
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
    const key = `bastioni/${code}`;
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
  const newRound = state?.id !== next.id || state.number !== next.number;
  if (newRound || state.cycle !== next.cycle || state.phase !== next.phase) order = [];
  if (newRound || state.step !== next.step || state.phase !== next.phase) selected = null;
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
    const data = { id: state.id, round: state.number, type, ...fields };
    apply(await api(`${API}/${session.code}/action`, data, session.token));
  } catch (error) {
    say(error.status ? error.message : 'Azione non confermata. Attendi la sincronizzazione.', true);
  } finally {
    busy = false;
    paint();
    sync();
  }
}

function coordinate(cell) {
  return `${String.fromCharCode(65 + cell % WIDTH)}${Math.floor(cell / WIDTH) + 1}`;
}

function paintBoard() {
  const legal = busy || offline ? [] : state?.legal ?? [];
  cells.forEach((button, cell) => {
    const piece = state?.board[cell];
    const home = HOMES.indexOf(cell);
    const source = legal.some(move => move.from === cell);
    const destination = legal.some(move => move.from === selected && move.to === cell);
    button.classList.toggle('last', state?.last?.to === cell || state?.last?.from === cell);
    button.classList.toggle('selectable', source);
    button.classList.toggle('selected', selected === cell);
    button.classList.toggle('destination', destination);
    button.classList.toggle('has-piece', Boolean(piece));
    const enabled = source || destination;
    button.tabIndex = enabled ? 0 : -1;
    button.setAttribute('aria-disabled', String(!enabled));
    const side = SIDES[piece?.seat];
    const occupying = piece ? `${piece.major ? 'comandante' : 'guardia'} ${side}` : 'libera';
    const base = home >= 0 ? `, base ${SIDES[home]}` : '';
    button.setAttribute('aria-label', `${coordinate(cell)}, ${occupying}${base}${destination ? ', destinazione' : ''}`);
    const mark = button.firstElementChild;
    mark.hidden = !piece;
    mark.className = piece ? `piece ${piece.major ? 'major' : ''} ${piece.seat === 0 ? 'sun' : 'moon'}` : '';
    mark.textContent = piece ? piece.major ? '◆' : '●' : '';
  });
}

function cardElement(card, seat, caption, interactive = false) {
  const el = document.createElement(interactive ? 'button' : 'div');
  el.className = 'card';
  if (interactive) el.type = 'button';
  const name = document.createElement('strong');
  name.textContent = card === null ? 'Coperta' : CARDS[card].name;
  el.append(name);
  if (card !== null) {
    const marks = new Set(cardOffsets(card, seat).map(([r, c]) => (r + 2) * 5 + c + 2));
    const diagram = document.createElement('span');
    diagram.className = 'diagram';
    diagram.setAttribute('aria-label', CARDS[card].description);
    diagram.setAttribute('role', 'img');
    el.title = CARDS[card].description;
    for (let i = 0; i < 25; i++) {
      const square = document.createElement('i');
      square.className = i === 12 ? 'origin' : marks.has(i) ? 'offset' : '';
      diagram.append(square);
    }
    el.append(diagram);
  }
  const label = document.createElement('small');
  label.textContent = caption;
  el.append(label);
  return el;
}

function paintOrder() {
  const { seat, orderSize } = state;
  $('available').replaceChildren(...CARDS.map((_, index) => {
    const position = order.indexOf(index);
    const card = cardElement(index, seat, position < 0 ? ' ' : `N. ${position + 1}`, true);
    card.setAttribute('aria-pressed', String(position >= 0));
    card.disabled = busy || offline || (position < 0 && order.length === orderSize);
    card.addEventListener('click', () => {
      order = position >= 0 ? order.filter(value => value !== index) : [...order, index];
      paintOrder();
      $('available').children[index]?.focus();
    });
    return card;
  }));
  put('sequence', order.length ? order.map(card => CARDS[card].name).join(' → ') :
    `Seleziona ${orderSize} carte nell’ordine in cui vuoi giocarle.`);
  $('undo').disabled = busy || offline || !order.length;
  $('lock').disabled = busy || offline || order.length !== orderSize;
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
    put('room-label', 'DUELLO A CARTE');
    put('round', 'Scacchiera');
    return;
  }

  const { seat, phase, players, starter, number, score, ready, turn, controller, winner, reason, next, resetVotes } = state;
  const rival = 1 - seat;
  const both = players.length === 2;
  const ordering = both && ((phase === 'setup' && !ready[seat]) || (phase === 'refill' && turn === seat));
  put('room-label', `STANZA ${state.code}`);
  put('round', `Round ${number} di 3`);
  put('you', `${players[seat]} · ${score[seat]}`);
  put('rival', both ? `${players[rival]} · ${score[rival]}` : 'Posto libero');
  $('face').hidden = !both || phase === 'setup';
  if (!$('face').hidden) {
    $('active').replaceChildren(...[seat, rival].map(index =>
      cardElement(state.activeCards[index], index, `${index === seat ? 'Tu' : 'Rivale'} · ${state.remaining[index]} rimaste`)));
  }
  $('order').hidden = !ordering;
  if (ordering) paintOrder();
  $('next').hidden = phase !== 'between';
  $('next').disabled = busy || offline || next[seat];
  put('next', next[seat] ? 'In attesa del rivale' : 'Pronto per il prossimo');
  $('reset').hidden = !both;
  $('reset').disabled = busy || offline;
  put('reset', resetVotes[seat] ? 'Annulla richiesta' : resetVotes[rival] ? 'Conferma reset' : 'Ricomincia partita');
  put('reset-status', resetVotes[seat] ? 'In attesa del rivale.' : '');

  let title;
  let detail;
  if (!both) {
    title = 'Invita un avversario';
    detail = 'Condividi il link o il codice della stanza.';
  } else if (phase === 'setup') {
    title = ordering ? 'Prepara la sequenza' : 'Sequenza confermata';
    detail = `${starter === seat ? 'Apri tu il round.' : `Apre ${players[starter]}.`} ${ordering ? 'Il rivale non vede il tuo ordine.' : 'Attendi il rivale.'}`;
  } else if (phase === 'refill') {
    title = ordering ? 'Riordina il mazzo' : 'Il rivale riordina';
    detail = ordering ? 'Scegli l’ordine di tutte e cinque le carte.' : 'Il tuo turno riprende dopo la conferma.';
  } else if (phase === 'move') {
    const takeover = turn !== controller;
    title = controller === seat ? (takeover ? 'Muovi un pezzo del rivale' : 'Tocca a te') :
      (takeover ? 'Il rivale muove un tuo pezzo' : `Tocca a ${players[turn]}`);
    detail = controller === seat ? 'Seleziona un pezzo e una delle caselle evidenziate.' : 'Attendi mentre il rivale sceglie la mossa.';
  } else {
    title = winner === seat ? (phase === 'finished' ? 'Hai vinto la partita' : 'Hai vinto il round') : `Vince ${players[winner]}`;
    detail = ({
      capture: 'Comandante catturato.', home: 'Base avversaria conquistata.',
      limit: 'Raggiunto il limite di 100 turni del round.'
    })[reason];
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
  clock.classList.toggle('expiring', seconds <= 10);
}

for (let index = 0; index < WIDTH * HEIGHT; index++) {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cell';
  cell.classList.toggle('alt', (Math.floor(index / WIDTH) + index % WIDTH) % 2 === 1);
  const home = HOMES.indexOf(index);
  if (home >= 0) cell.classList.add('home', home === 0 ? 'home-amber' : 'home-jade');
  cell.append(document.createElement('span'));
  cell.addEventListener('click', () => {
    if (!state || busy || offline) return;
    if (state.legal.some(move => move.from === selected && move.to === index)) {
      act('move', { from: selected, to: index, step: state.step });
    } else if (state.legal.some(move => move.from === index)) {
      selected = selected === index ? null : index;
      paintBoard();
    }
  });
  board.append(cell);
  cells.push(cell);
}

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
$('lock').addEventListener('click', () => act('order', { cards: order, cycle: state.cycle }));
$('undo').addEventListener('click', () => { order.pop(); paintOrder(); });
$('next').addEventListener('click', () => act('next'));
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
