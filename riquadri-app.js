const $ = id => document.getElementById(id);
const API = '/api/riquadri/rooms';
const PAGE = '/giochi/riquadri';
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
let session, state;
let marks = [];
let anchor = null;
let solutionIndex = 0;
let gridKey;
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
    const key = `riquadri/${code}`;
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
  if (next.id !== state?.id || next.number !== state.number) {
    marks = [];
    anchor = null;
    solutionIndex = 0;
    $('value').value = '';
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

const grid = $('grid');
const value = $('value');
const isReview = () => state.phase === 'review' || state.phase === 'finished';

function rectangle(a, b) {
  const w = state.width;
  const y1 = Math.floor(a / w);
  const y2 = Math.floor(b / w);
  const x1 = a % w;
  const x2 = b % w;
  return [Math.min(y1,y2), Math.min(x1,x2), Math.max(y1,y2), Math.max(x1,x2)];
}

function mark(index) {
  if (state.phase !== 'play') return;
  if (anchor === null) anchor = index;
  else {
    const bounds = rectangle(anchor, index);
    const found = marks.findIndex(entry => entry.every((coord, i) => coord === bounds[i]));
    if (found < 0) marks.push(bounds);
    else marks.splice(found, 1);
    anchor = null;
  }
  paintGrid();
}

function covers(index, [top,left,bottom,right]) {
  const x = index % state.width;
  const y = Math.floor(index / state.width);
  return x >= left && x <= right && y >= top && y <= bottom;
}

function paintGrid() {
  $('board-panel').hidden = state.board.length === 0;
  if (!state.board.length) return;
  put('target', String(state.target));
  const key = `${state.id}:${state.number}`;
  if (gridKey !== key) {
    gridKey = key;
    grid.style.setProperty('--width', state.width);
    grid.replaceChildren(...state.board.map((number,index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cell';
      button.textContent = number === 0 ? '' : String(number).replace('-', '−');
      const name = `${String.fromCharCode(65 + index % state.width)}${Math.floor(index / state.width) + 1}`;
      button.setAttribute('aria-label', `${name}, ${number}`);
      button.addEventListener('click', () => mark(index));
      return button;
    }));
  }
  const review = isReview();
  const solution = state.solution[solutionIndex];
  [...grid.children].forEach((button,index) => {
    button.disabled = review;
    button.classList.toggle('mark', !review && marks.some(bounds => covers(index,bounds)));
    button.classList.toggle('anchor', !review && anchor === index);
    button.classList.toggle('solution', review && Boolean(solution && covers(index,solution)));
  });
  $('notes').hidden = review;
  put('note-status', anchor === null ? `${marks.length} segnati · Tocca due angoli per prendere nota.` : 'Ora tocca l’altro angolo.');
  $('clear-notes').disabled = !marks.length && anchor === null;
  $('review').hidden = !review;
  if (review) {
    put('solution-index', `Rettangolo ${solutionIndex + 1} di ${state.solution.length}`);
    $('previous').disabled = solutionIndex === 0;
    $('following').disabled = solutionIndex === state.solution.length - 1;
  }
}

function paint() {
  $('lobby').hidden = Boolean(state);
  $('game').hidden = !state;
  $('invite').hidden = !state;
  $('create').disabled = busy;
  $('join').querySelector('[type=submit]').disabled = busy;
  if (!state) return;
  const {phase, players, code, seat, number, score, ready, buzzer, locked, resetVotes, replies, winner} = state;
  const rival = 1 - seat;
  const both = players.length === 2;
  const unavailable = busy || offline;
  const previousAnswer = !$('answer').hidden;
  const answering = phase === 'play' && buzzer === seat && !locked[seat];
  put('room-label', `STANZA ${code}`);
  put('stage-label', `ROUND ${number} DI 5`);
  $('ready').hidden = !both || phase !== 'ready';
  $('ready').disabled = unavailable || ready[seat];
  $('buzz').hidden = phase !== 'play' || answering || locked[seat];
  $('buzz').disabled = unavailable || buzzer !== null;
  $('answer').hidden = !answering;
  $('answer').querySelector('button').disabled = unavailable;
  if (answering && !previousAnswer) { value.value = ''; value.focus(); }
  $('next').hidden = phase !== 'review';
  $('next').disabled = unavailable || !ready[seat];
  put('next', ready[seat] ? 'Prossima griglia' : 'Attendi il rivale');
  $('reset').hidden = !both;
  $('reset').disabled = unavailable;
  put('reset', resetVotes[seat] ? 'Annulla richiesta' : resetVotes[rival] ? 'Conferma nuova partita' : 'Ricomincia');
  put('reset-status', resetVotes[seat] ? 'In attesa del rivale.' : '');

  if (!both) {
    put('status','Invita un avversario');
    put('detail','Condividi il link o il codice della stanza.');
  } else if (phase === 'ready') {
    put('status','Pronti per la prima griglia?');
    put('detail',ready[seat] ? 'In attesa del rivale.' : 'Il tempo parte quando entrambi siete pronti.');
  } else if (isReview()) {
    const overall = score[0] === score[1] ? null : Number(score[1] > score[0]);
    const summary = overall === null ? 'Pareggio' : overall === seat ? 'Hai vinto la partita' : `Vince ${players[overall]}`;
    put('status',phase === 'finished' ? summary : winner === null ? 'Round senza punti' : winner === seat ? 'Hai vinto il round' : `Punto a ${players[winner]}`);
    put('detail',`I rettangoli validi erano ${state.solution.length}.${phase === 'review' ? ' La prossima griglia parte dopo la revisione.' : ''}`);
  } else if (locked[seat]) {
    put('status','Tentativo chiuso');
    put('detail',replies[seat] === null ? 'Hai esaurito i secondi per rispondere.' : 'La risposta non era corretta. Aspetta la fine del round.');
  } else if (answering) {
    put('status','Invia il conteggio');
    put('detail','Scrivi quanti rettangoli raggiungono l’obiettivo.');
  } else {
    put('status','Conta i rettangoli');
    put('detail',buzzer === null ? 'Prenota la risposta quando hai trovato il totale. Le caselle vuote valgono zero.' :
      `${players[buzzer]} sta rispondendo. Puoi continuare a contare.`);
  }

  $('scores').replaceChildren(...players.map((name,index) => {
    const group = document.createElement('div');
    const label = document.createElement('small');
    label.textContent = index === seat ? 'Tu' : name;
    const points = document.createElement('strong');
    points.textContent = `${score[index]} punti`;
    group.append(label, points);
    return group;
  }));
  paintGrid();
  paintClock();
}

function paintClock() {
  const deadline = state?.answerUntil ?? state?.deadline;
  $('clock').hidden = deadline == null;
  if (deadline == null) return;
  const left = Math.max(0, Math.ceil((deadline - Date.now() - clockOffset) / 1000));
  put('clock',`${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}`);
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
$('ready').addEventListener('click', () => act('ready'));
$('buzz').addEventListener('click', () => act('buzz'));
$('next').addEventListener('click', () => act('next'));
$('answer').addEventListener('submit', event => {
  event.preventDefault();
  const raw = value.value.trim();
  if (!/^\d+$/.test(raw)) return say('Inserisci un numero intero non negativo.', true);
  act('answer',{value:Number(raw)});
});
$('clear-notes').addEventListener('click', () => { marks = []; anchor = null; paintGrid(); });
$('previous').addEventListener('click', () => { solutionIndex--; paintGrid(); });
$('following').addEventListener('click', () => { solutionIndex++; paintGrid(); });
$('reset').addEventListener('click', () => act('reset', {vote:!state.resetVotes[state.seat]}));
const initialCode = new URLSearchParams(location.search).get('stanza')?.toUpperCase();
if (CODE.test(initialCode ?? '')) {
  $('code').value = initialCode;
  const token = saveToken(initialCode);
  if (token) session = {code:initialCode,token};
}
paint();
sync();
setInterval(sync,600);
setInterval(paintClock,200);
