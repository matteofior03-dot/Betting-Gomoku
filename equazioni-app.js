const $ = id => document.getElementById(id);
const API = '/api/equazioni/rooms';
const PAGE = '/giochi/equazioni';
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
let session, state;
let draft = '';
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
    const key = `equazioni/${code}`;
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
  if (next.id !== state?.id || next.phase !== state.phase || next.round !== state.round) {
    draft = '';
    say('');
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
    const data = { id: state.id, round: state.round, type, ...fields };
    apply(await api(`${API}/${session.code}/action`, data, session.token));
  } catch (error) {
    say(error.status ? error.message : 'Azione non confermata. Attendi la sincronizzazione.', true);
  } finally {
    busy = false;
    paint();
    sync();
  }
}

const input = $('value');
const symbols = '0123456789+-*/=^';
const glyphs = { '-': '−', '*': '×', '/': '÷' };
const hints = { exact: 'posizione giusta', present: 'altra posizione', absent: 'assente o in eccesso' };
const canEdit = () => state?.players.length === 2 && state.phase !== 'finished' &&
  !state.ready[state.seat] && !busy && !offline;
let previousHistory;

function row(value, colors, length = value.length) {
  const line = document.createElement('div');
  line.className = 'tiles';
  line.style.setProperty('--length', length);
  for (let i = 0; i < length; i++) {
    const tile = document.createElement('span');
    const char = glyphs[value[i]] ?? value[i] ?? '';
    tile.className = colors ? `tile ${colors[i]}` : 'tile';
    tile.textContent = char;
    if (colors) tile.setAttribute('aria-label', `Casella ${i + 1}, ${char}, ${hints[colors[i]]}`);
    line.append(tile);
  }
  return line;
}

function lineWithLabel(label, value, colors) {
  const block = document.createElement('div');
  const title = document.createElement('p');
  title.textContent = label;
  block.append(title);
  if (value) block.append(row(value, colors));
  return block;
}

function paintHistory() {
  const history = state?.history ?? [];
  const key = JSON.stringify([state?.id, history]);
  if (previousHistory === key) return;
  previousHistory = key;
  $('turns').hidden = !history.length;
  $('history').replaceChildren(...[...history].reverse().map(({round, attempts}) => {
    const section = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = `Turno ${round}`;
    section.append(title);
    for (const index of [state.seat, 1 - state.seat]) {
      const attempt = attempts[index];
      const player = index === state.seat ? 'Tu' : state.players[index];
      section.append(lineWithLabel(attempt ? player : `${player} · Nessun tentativo`, attempt?.value, attempt?.colors));
    }
    return section;
  }));
}

function paintEditor() {
  const editable = canEdit();
  $('editor').hidden = !editable;
  if (!editable) return;
  if (input.value !== draft) input.value = draft;
  $('entry').replaceChildren(row(draft, null, state.length));
  $('send').disabled = draft.length !== state.length;
  $('clear').disabled = !draft;
  put('send', state.phase === 'secret' ? 'Invia equazione' : 'Invia tentativo');
}

function paint() {
  $('lobby').hidden = Boolean(state);
  $('game').hidden = !state;
  $('invite').hidden = !state;
  $('create').disabled = busy;
  $('join').querySelector('[type=submit]').disabled = busy;
  paintClock();
  if (!state) return;
  const { seat, players, phase, ready, length, round, winner, reason, ownSecret, ownPending, solutions, resetVotes } = state;
  const rival = 1 - seat;
  const both = players.length === 2;
  put('room-label', `STANZA ${state.code}`);
  put('stage', phase === 'guess' ? `TENTATIVO ${round} · ${length} CASELLE` : `${length} CASELLE`);
  put('rival', both && phase !== 'finished' ? `${players[rival]} · ${ready[rival] ? 'Ha inviato' : 'Sta scrivendo'}` : '');
  if (!both) {
    put('status', 'Invita un avversario');
    put('detail', 'Condividi il link o il codice della stanza.');
  } else if (phase === 'finished') {
    put('status', winner === null ? 'Pareggio' : winner === seat ? 'Hai vinto' : `Vince ${players[winner]}`);
    put('detail', reason === 'secret-time' ? 'Il tempo per inviare le equazioni iniziali è scaduto.' :
      winner === null ? 'Avete indovinato nello stesso turno.' : 'L’equazione è stata indovinata.');
  } else {
    put('status', ready[seat] ? 'Risposta inviata' : phase === 'secret' ? 'Scrivi la tua equazione' : 'Indovina l’equazione');
    put('detail', ready[seat] ? (ownPending ? `Il tuo tentativo: ${ownPending}. Attendi il rivale.` : 'Attendi il rivale.') :
      phase === 'secret' ? 'I due lati devono avere lo stesso valore. La tua equazione resta segreta.' :
      'Puoi provare qualsiasi combinazione di cifre e simboli. Gli indizi appaiono alla fine del turno.');
  }
  $('solutions').hidden = !solutions;
  if (solutions) $('solutions').replaceChildren(...solutions.map((value, index) =>
    lineWithLabel(`Equazione di ${players[index]}`, value)));
  $('secret').hidden = !ownSecret || Boolean(solutions);
  if (ownSecret && !solutions) $('own-secret').replaceChildren(row(ownSecret));
  $('reset').hidden = !both;
  $('reset').disabled = busy || offline;
  put('reset', resetVotes[seat] ? 'Annulla richiesta' : resetVotes[rival] ? 'Conferma nuova partita' : 'Ricomincia partita');
  put('reset-status', resetVotes[seat] ? 'In attesa del rivale.' : '');
  paintEditor();
  paintHistory();
}

function paintClock() {
  const clock = $('clock');
  clock.hidden = !state?.deadline;
  if (clock.hidden) return;
  const seconds = Math.max(0, Math.ceil((state.deadline - Date.now() - clockOffset) / 1000));
  put('clock', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
  clock.classList.toggle('low', seconds <= 20);
}

function submit() {
  if (canEdit() && draft.length === state.length) act(state.phase, { value: draft });
}

input.addEventListener('input', () => {
  const normalized = input.value.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-');
  draft = [...normalized].filter(char => symbols.includes(char)).join('').slice(0, state.length);
  paintEditor();
});
input.addEventListener('keydown', event => {
  if (event.key === 'Enter') submit();
});
for (const char of symbols) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = glyphs[char] ?? char;
  button.addEventListener('click', () => {
    if (!canEdit() || draft.length >= state.length) return;
    draft += char;
    paintEditor();
  });
  $('keys').append(button);
}

$('send').addEventListener('click', submit);
$('clear').addEventListener('click', () => { draft = ''; paintEditor(); input.focus(); });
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
