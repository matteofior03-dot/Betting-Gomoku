import { randomInt, randomUUID } from 'node:crypto';

const STAGE_MS = 300_000;
const SYMBOLS = /^[0-9+*/^=\-]+$/;
const EXPRESSION = /^(?:0|[1-9]\d*)(?:\^[0-9])?(?:[+*/-](?:0|[1-9]\d*)(?:\^[0-9])?)*$/;
let lastLength;

function term(tokens) {
  let value = BigInt(tokens.shift());
  if (tokens[0] === '^') {
    tokens.shift();
    const exponent = BigInt(tokens.shift());
    if (value === 0n && exponent === 0n) throw new Error('La potenza 0^0 non è ammessa.');
    value **= exponent;
  }
  return value;
}

function product(tokens) {
  let numerator = term(tokens);
  let denominator = 1n;
  while (tokens[0] === '*' || tokens[0] === '/') {
    const operation = tokens.shift();
    const value = term(tokens);
    if (operation === '*') numerator *= value;
    else {
      if (value === 0n) throw new Error('Non puoi dividere per zero.');
      denominator *= value;
    }
  }
  return [numerator, denominator];
}

function evaluate(expression) {
  const tokens = expression.match(/\d+|[^\d]/g);
  let [numerator, denominator] = product(tokens);
  while (tokens.length) {
    const sign = tokens.shift() === '+' ? 1n : -1n;
    const [n, d] = product(tokens);
    numerator = numerator * d + sign * n * denominator;
    denominator *= d;
  }
  return [numerator, denominator];
}

export function validateEquation(value) {
  const sides = value.split('=');
  if (sides.length !== 2 || !sides.every(side => EXPRESSION.test(side))) {
    return 'Usa un solo =, niente segni consecutivi o zeri iniziali. Dopo ^ serve una sola cifra.';
  }
  try {
    const [a, b] = sides.map(evaluate);
    if (a[0] * b[1] !== b[0] * a[1]) return 'I due lati dell’equazione devono avere lo stesso valore.';
  } catch (error) {
    return error.message;
  }
}

export function colorsFor(target, attempt) {
  const colors = Array(target.length).fill('absent');
  const remaining = new Map();
  for (let i = 0; i < target.length; i++) {
    if (target[i] === attempt[i]) colors[i] = 'exact';
    else remaining.set(target[i], (remaining.get(target[i]) ?? 0) + 1);
  }
  for (let i = 0; i < target.length; i++) {
    if (colors[i] === 'exact' || !(remaining.get(attempt[i]) > 0)) continue;
    colors[i] = 'present';
    remaining.set(attempt[i], remaining.get(attempt[i]) - 1);
  }
  return colors;
}

export function newMatch(previousLength) {
  const lengths = [9, 10, 11].filter(length => length !== previousLength && length !== lastLength);
  lastLength = lengths[randomInt(lengths.length)];
  return {
    id: randomUUID(), length: lastLength, phase: 'secret', round: 0,
    secrets: [null, null], pending: [null, null], history: [], deadline: null,
    winner: null, reason: null, resetVotes: [false, false]
  };
}

function finish(match, winner, reason) {
  match.phase = 'finished';
  match.winner = winner;
  match.reason = reason;
  match.deadline = null;
}

function nextGuess(match, now) {
  match.phase = 'guess';
  match.round++;
  match.pending = [null, null];
  match.deadline = now + STAGE_MS;
}

function closeGuesses(match, now) {
  const attempts = match.pending.map((value, seat) => value === null ? null : {
    value, colors: colorsFor(match.secrets[1 - seat], value)
  });
  if (attempts.some(Boolean)) match.history.push({ round: match.round, attempts });
  const hits = match.pending.map((value, seat) => value === match.secrets[1 - seat]);
  if (hits.some(Boolean)) {
    finish(match, hits.every(Boolean) ? null : Number(hits[1]), 'solved');
  } else nextGuess(match, now);
}

function tick(room, now) {
  const match = room.match;
  if (room.players.length < 2 || match.phase === 'finished') return;
  if (match.deadline === null) match.deadline = now + STAGE_MS;
  if (now < match.deadline) return;
  if (match.phase === 'secret') {
    const winner = match.secrets[0] ? 0 : match.secrets[1] ? 1 : null;
    finish(match, winner, 'secret-time');
  } else closeGuesses(match, now);
}

export function view(room, seat, now = Date.now()) {
  tick(room, now);
  const { id, length, phase, round, secrets, pending, history, deadline, winner, reason, resetVotes } = room.match;
  return {
    id, length, phase, round, history, deadline, winner, reason, resetVotes, now, seat,
    code: room.code, players: room.players.map(player => player.name),
    ready: (phase === 'secret' ? secrets : pending).map(Boolean),
    ownSecret: secrets[seat], ownPending: phase === 'guess' ? pending[seat] : null,
    solutions: phase === 'finished' && reason === 'solved' ? secrets : null
  };
}

export function play(room, seat, action, now = Date.now()) {
  if (room.players.length < 2) return 'Prima invita un avversario.';
  const match = room.match;
  if (action.id !== match.id) return 'La partita è cambiata.';
  tick(room, now);
  if (action.type === 'reset') {
    if (typeof action.vote !== 'boolean') return 'Scelta non valida.';
    match.resetVotes[seat] = action.vote;
    if (match.resetVotes.every(Boolean)) {
      room.match = newMatch(match.length);
      tick(room, now);
    }
    return;
  }
  if (action.type !== match.phase || action.round !== match.round || match.phase === 'finished') {
    return 'Questa fase è già terminata.';
  }

  const value = typeof action.value === 'string' ? action.value : '';
  if (value.length !== match.length || !SYMBOLS.test(value)) {
    return `Inserisci esattamente ${match.length} cifre o simboli ammessi.`;
  }
  if (match.phase === 'secret') {
    if (match.secrets[seat] !== null) return 'Hai già inviato l’equazione.';
    const error = validateEquation(value);
    if (error) return error;
    match.secrets[seat] = value;
    if (match.secrets.every(Boolean)) nextGuess(match, now);
  } else {
    if (match.pending[seat] !== null) return 'Hai già inviato il tentativo.';
    match.pending[seat] = value;
    if (match.pending.every(Boolean)) closeGuesses(match, now);
  }
}
