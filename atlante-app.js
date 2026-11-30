const $ = id => document.getElementById(id);
const API = '/api/atlante/rooms';
const PAGE = '/giochi/atlante';
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
let session, state;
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
    const key = `atlante/${code}`;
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
  if (next.id !== state?.id || next.number !== state.number) say('');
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

async function openRoom(join, mode) {
  if (busy) return;
  const code = $('code').value.trim().toUpperCase();
  if (join && !CODE.test(code)) return say('Inserisci il codice di sei caratteri.', true);
  busy = true;
  version++;
  say('');
  paint();
  try {
    const result = await api(join ? `${API}/${code}/join` : API, { name: $('name').value, mode });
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
const flagNames = new Intl.DisplayNames(['it'], { type:'region' });
const flagName = code => flagNames.of(code.toUpperCase());
const flagUrl = code => `/bandiere/${code}.svg`;
let preloadKey;
let imagesReady = false;
let gridKey;
let currentFlag;

function loadRoundImages() {
  if (!state.preload.length) return;
  const key = `${state.id}:${state.number}`;
  if (key === preloadKey) return;
  preloadKey = key;
  imagesReady = false;
  Promise.all(state.preload.map(code => {
    const image = new Image();
    image.src = flagUrl(code);
    return image.decode();
  })).then(() => {
    if (preloadKey !== key) return;
    imagesReady = true;
    paint();
  }).catch(() => {
    if (preloadKey !== key) return;
    say('Caricamento delle bandiere interrotto. Ricarica la pagina per riprovare.', true);
  });
}

function paintGrid() {
  const { seat, choices, correct, phase, ownSelection, submitted } = state;
  const showing = choices.length > 0;
  grid.hidden = !showing;
  if (!showing) return;
  const reveal = phase === 'result' || phase === 'finished';
  const key = JSON.stringify([choices,correct,ownSelection,phase,submitted[seat],offline]);
  if (gridKey !== key) {
    gridKey = key;
    const focused = document.activeElement?.dataset.flag;
    grid.replaceChildren(...choices.map(code => {
      const pick = ownSelection.includes(code);
      const hit = correct.includes(code);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'flag';
      button.dataset.flag = code;
      button.setAttribute('aria-label', flagName(code) + (reveal ? (hit ? ', risposta corretta' : ', distrattore') : ''));
      button.setAttribute('aria-pressed', String(pick));
      button.disabled = reveal || submitted[seat] || offline;
      const icon = document.createElement('img');
      icon.alt = '';
      icon.src = flagUrl(code);
      button.append(icon);
      if (reveal && (hit || pick)) {
        button.classList.add(hit ? 'correct' : 'wrong');
        const mark = document.createElement('span');
        mark.className = 'mark';
        mark.textContent = hit ? (pick ? '✓' : '○') : '×';
        mark.setAttribute('aria-hidden', 'true');
        button.append(mark);
      }
      button.addEventListener('click', () => {
        if (busy || offline) return;
        if (!pick && ownSelection.length === 5) return say('Hai già scelto cinque bandiere. Deselezionane una per cambiarla.');
        const picks = pick ? ownSelection.filter(value => value !== code) : [...ownSelection, code];
        act('pick', { picks });
      });
      return button;
    }));
    if (focused) [...grid.children].find(button => button.dataset.flag === focused)?.focus({ preventScroll:true });
  }
}

function setFlash(code) {
  const flash = $('flash');
  flash.hidden = !code;
  if (code === currentFlag) return;
  currentFlag = code;
  if (code) {
    flash.src = flagUrl(code);
    flash.alt = flagName(code);
  }
}

function paintSequence() {
  const clock = $('clock');
  const { sequence, startAt, phase, deadline } = state ?? {};
  clock.hidden = deadline == null;
  if (deadline == null) { setFlash(null); return; }
  const now = Date.now() + clockOffset;
  const elapsed = now - startAt;
  if (sequence?.length && elapsed >= 0 && elapsed < 30_000) {
    const step = Math.floor(elapsed / 1000);
    setFlash(sequence[step % 10]);
    put('status', 'Memorizza le bandiere');
    put('detail', `Passaggio ${Math.floor(step / 10) + 1}/3 · Bandiera ${step % 10 + 1}/10`);
    put('clock', `${30 - step} s`);
  } else {
    setFlash(null);
    if (phase === 'study' || phase === 'pause') {
      put('status', 'Pausa');
      put('detail', 'Preparati a scegliere cinque bandiere.');
    }
    const end = phase === 'study' ? startAt + 35_000 : deadline;
    put('clock', `${Math.max(0, Math.ceil((end - now) / 1000))} s`);
  }
}

function paint() {
  $('lobby').hidden = Boolean(state);
  $('game').hidden = !state;
  $('invite').hidden = !state || state.seats === 1;
  $('create').disabled = busy;
  $('solo').disabled = busy;
  $('join').querySelector('[type=submit]').disabled = busy;
  if (!state) return;
  const { phase, seat, seats, players, number, ready, submitted, ownSelection, totals, earned, resetVotes } = state;
  const waiting = players.length < seats;
  const result = phase === 'result' || phase === 'finished';
  if (!waiting && phase === 'ready') loadRoundImages();
  put('room-label', seats === 1 ? 'ALLENAMENTO' : `STANZA ${state.code}`);
  put('stage-label', `ROUND ${number} DI 3`);
  const readyButton = $('ready');
  readyButton.hidden = waiting || phase !== 'ready';
  readyButton.disabled = busy || offline || !imagesReady || ready[seat];
  $('confirm').hidden = phase !== 'guess' || submitted[seat];
  $('confirm').disabled = busy || offline || ownSelection.length === 0;
  $('next').hidden = phase !== 'result';
  $('next').disabled = busy || offline || !ready[seat];
  put('next', ready[seat] ? 'Prossimo round' : 'Attendi il rivale');
  $('reset').hidden = waiting;
  $('reset').disabled = busy || offline;
  put('reset', resetVotes[seat] ? 'Annulla richiesta' : resetVotes[1-seat] ? 'Conferma nuova partita' : 'Ricomincia');
  put('reset-status', resetVotes[seat] ? 'In attesa del rivale.' : '');
  if (waiting) {
    put('status', 'Invita un avversario');
    put('detail', 'Condividi il link o il codice della stanza.');
  } else if (phase === 'ready') {
    put('status', 'Pronto a memorizzare?');
    put('detail', ready[seat] ? 'In attesa del rivale.' : imagesReady ? 'Premi «Sono pronto» per iniziare.' : 'Caricamento delle bandiere…');
  } else if (phase === 'countdown') {
    put('status', 'La sequenza sta per iniziare');
    put('detail', 'Guarda il centro dello schermo.');
  } else if (phase === 'guess') {
    put('status', submitted[seat] ? 'Scelta confermata' : 'Quali hai già visto?');
    put('detail', submitted[seat] ? 'In attesa della fine del round.' : `${ownSelection.length}/5 selezionate.`);
  } else if (result) {
    const winner = totals[0] === totals[1] ? null : Number(totals[1] > totals[0]);
    const end = seats === 1 ? 'Allenamento concluso' : winner === null ? 'Pareggio' : winner === seat ? 'Hai vinto' : `Vince ${players[winner]}`;
    put('status', phase === 'finished' ? end : 'Risultato del round');
    put('detail', `Hai riconosciuto ${earned[seat]} bandiere su 5. ✓ Corretta scelta · ○ Corretta mancata · × Errata scelta.`);
  }
  $('scores').replaceChildren(...players.map((name, index) => {
    const item = document.createElement('div');
    const label = document.createElement('small');
    label.textContent = index === seat ? 'Tu' : name;
    const score = document.createElement('strong');
    score.textContent = `${totals[index]} / 15`;
    item.append(label, score);
    return item;
  }));
  paintGrid();
  paintSequence();
}

$('create').addEventListener('click', () => openRoom(false));
$('solo').addEventListener('click', () => openRoom(false, 'solo'));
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
$('ready').addEventListener('click', () => { if (imagesReady) act('ready'); });
$('next').addEventListener('click', () => act('next'));
$('confirm').addEventListener('click', () => act('confirm', { picks: state.ownSelection }));
$('reset').addEventListener('click', () => act('reset', { vote: !state.resetVotes[state.seat] }));

const initialCode = new URLSearchParams(location.search).get('stanza')?.toUpperCase();
if (CODE.test(initialCode ?? '')) {
  $('code').value = initialCode;
  const token = saveToken(initialCode);
  if (token) session = { code: initialCode, token };
}
paint();
sync();
setInterval(sync, 350);
setInterval(paintSequence, 40);
