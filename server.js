import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import * as controluce from './game.js';
import * as bastioni from './bastioni.js';
import * as intrecci from './intrecci.js';
import * as equazioni from './equazioni.js';
import * as atlante from './atlante.js';
import * as riquadri from './riquadri.js';
import * as puzzle from './puzzle.js';

const roomRoutes = new Map([
  ['/api/rooms', controluce],
  ['/api/bastioni/rooms', bastioni],
  ['/api/intrecci/rooms', intrecci],
  ['/api/equazioni/rooms', equazioni],
  ['/api/atlante/rooms', atlante],
  ['/api/riquadri/rooms', riquadri],
  ['/api/puzzle/rooms', puzzle]
]);

const rooms = new Map();
const ROOM_LIMIT = 500;
const ROOM_TTL = 6 * 60 * 60 * 1000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const roomCode = /^[A-HJ-NP-Z2-9]{6}$/;
const assets = new Map([
  ['/', ['sala.html', 'text/html; charset=utf-8']],
  ['/sala.css', ['sala.css', 'text/css; charset=utf-8']],
  ['/giochi/controluce', ['controluce.html', 'text/html; charset=utf-8']],
  ['/giochi/bastioni', ['bastioni.html', 'text/html; charset=utf-8']],
  ['/giochi/bastioni/stile.css', ['bastioni.css', 'text/css; charset=utf-8']],
  ['/giochi/bastioni/app.js', ['bastioni-app.js', 'application/javascript; charset=utf-8']],
  ['/giochi/bastioni/cartes.js', ['bastioni-carte.js', 'application/javascript; charset=utf-8']],
  ['/giochi/intrecci', ['intrecci.html', 'text/html; charset=utf-8']],
  ['/giochi/intrecci/stile.css', ['intrecci.css', 'text/css; charset=utf-8']],
  ['/giochi/intrecci/app.js', ['intrecci-app.js', 'application/javascript; charset=utf-8']],
  ['/giochi/equazioni', ['equazioni.html', 'text/html; charset=utf-8']],
  ['/giochi/equazioni/stile.css', ['equazioni.css', 'text/css; charset=utf-8']],
  ['/giochi/equazioni/app.js', ['equazioni-app.js', 'application/javascript; charset=utf-8']],
  ['/giochi/atlante', ['atlante.html', 'text/html; charset=utf-8']],
  ['/giochi/atlante/stile.css', ['atlante.css', 'text/css; charset=utf-8']],
  ['/giochi/atlante/app.js', ['atlante-app.js', 'application/javascript; charset=utf-8']],
  ['/giochi/riquadri', ['riquadri.html', 'text/html; charset=utf-8']],
  ['/giochi/riquadri/stile.css', ['riquadri.css', 'text/css; charset=utf-8']],
  ['/giochi/riquadri/app.js', ['riquadri-app.js', 'application/javascript; charset=utf-8']],
  ['/giochi/puzzle', ['puzzle.html', 'text/html; charset=utf-8']],
  ['/giochi/puzzle/stile.css', ['puzzle.css', 'text/css; charset=utf-8']],
  ['/giochi/puzzle/app.js', ['puzzle-app.js', 'application/javascript; charset=utf-8']],
  ['/giochi/puzzle/geometria.js', ['puzzle-geometria.js', 'application/javascript; charset=utf-8']],
  ['/style.css', ['controluce.css', 'text/css; charset=utf-8']],
  ['/app.js', ['controluce-app.js', 'application/javascript; charset=utf-8']]
].map(([path, [file, type]]) => [path, { type, body: readFileSync(new URL(`./${file}`, import.meta.url)) }]));

const flagAssets = new Map(atlante.FLAGS.map(code => [
  `/bandiere/${code}.svg`,
  readFileSync(new URL(`./node_modules/flag-icons/flags/4x3/${code}.svg`, import.meta.url))
]));

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function fail(res, status, error) {
  json(res, status, { error });
}

async function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw Object.assign(new Error('Formato della richiesta non valido.'), { status: 415 });
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 2048) {
      req.resume();
      throw Object.assign(new Error('Richiesta troppo grande.'), { status: 413 });
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // Return the same error for malformed JSON and non-object bodies.
  }
  throw Object.assign(new Error('Richiesta non valida.'), { status: 400 });
}

function newCode() {
  let code;
  do {
    code = Array.from(randomBytes(6), byte => alphabet[byte % alphabet.length]).join('');
  } while (rooms.has(code));
  return code;
}

function addPlayer(room, body, res) {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 24) : '';
  const seat = room.players.length;
  const token = randomBytes(32).toString('hex');
  room.players.push({ name: name || `Giocatore ${seat + 1}`, token });
  room.touched = Date.now();
  json(res, 201, { token, state: room.engine.view(room, seat) });
}

function findRoom(code) {
  const room = rooms.get(code);
  if (!room || Date.now() - room.touched >= ROOM_TTL) {
    rooms.delete(code);
    return;
  }
  return room;
}

function expireRooms() {
  for (const code of rooms.keys()) findRoom(code);
}

async function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;
  if (req.method === 'GET' && path === '/' && url.searchParams.has('stanza')) {
    res.writeHead(302, { Location: '/giochi/controluce' + url.search });
    return res.end();
  }
  if (req.method === 'GET' && path === '/health') return json(res, 200, { ok: true });

  if (req.method === 'GET' && flagAssets.has(path)) {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
    return res.end(flagAssets.get(path));
  }

  if (req.method === 'GET' && assets.has(path)) {
    const asset = assets.get(path);
    res.writeHead(200, { 'Content-Type': asset.type });
    return res.end(asset.body);
  }

  const parts = path.split('/');
  const rootLength = parts[3] === 'rooms' ? 4 : 3;
  const engine = roomRoutes.get(parts.slice(0, rootLength).join('/'));
  const [code, operation, extra] = parts.slice(rootLength);
  if (!engine) return fail(res, 404, 'Pagina non trovata.');

  if (code === undefined && req.method === 'POST') {
    const body = await readJson(req);
    expireRooms();
    if (rooms.size >= ROOM_LIMIT) return fail(res, 503, 'Troppe stanze attive. Riprova più tardi.');
    const mode = engine === puzzle ? body.capacity : engine === atlante || engine === riquadri ? body.mode : undefined;
    const room = { code: newCode(), players: [], engine, match: engine.newMatch(mode), touched: Date.now() };
    rooms.set(room.code, room);
    return addPlayer(room, body, res);
  }

  if (!roomCode.test(code ?? '') || extra !== undefined) {
    return fail(res, 404, 'Pagina non trovata.');
  }

  if (operation === 'join' && req.method === 'POST') {
    const body = await readJson(req);
    const room = findRoom(code);
    if (!room || room.engine !== engine) return fail(res, 404, 'Stanza inesistente o scaduta.');
    if (room.players.length >= (room.engine.playerLimit?.(room.match) ?? 2)) return fail(res, 409, 'La stanza è già al completo.');
    return addPlayer(room, body, res);
  }

  const isState = operation === 'state' && req.method === 'GET';
  const isAction = operation === 'action' && req.method === 'POST';
  if (!isState && !isAction) return fail(res, 404, 'Pagina non trovata.');

  const body = isAction ? await readJson(req) : null;
  const room = findRoom(code);
  if (!room || room.engine !== engine) return fail(res, 404, 'Stanza inesistente o scaduta.');
  const authorization = req.headers.authorization;
  const seat = room.players.findIndex(player => authorization === `Bearer ${player.token}`);
  if (seat < 0) return fail(res, 401, 'Sessione non valida.');

  room.touched = Date.now();
  if (isAction) {
    const error = engine.play(room, seat, body);
    if (error) return fail(res, 409, error);
  }
  return json(res, 200, engine.view(room, seat));
}

setInterval(expireRooms, 10 * 60 * 1000).unref();
createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  handle(req, res).catch(error => {
    if (!error.status) console.error(error);
    if (!res.headersSent) fail(res, error.status || 500, error.status ? error.message : 'Errore del server.');
  });
}).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => {
  console.log(`Sala Strategia in ascolto sulla porta ${process.env.PORT || 3000}`);
});
