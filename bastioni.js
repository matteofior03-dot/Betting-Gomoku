import { randomInt, randomUUID } from 'node:crypto';
import { CARDS, HEIGHT, HOMES, WIDTH, cardOffsets } from './public/giochi/bastioni/cartes.js';

const MOVE_TIME = 90_000;
const TAKEOVER_TIME = 30_000;
const ORDER_TIME = 90_000;
const MAX_TURNS = 100;

function initialBoard() {
  const board = Array(WIDTH * HEIGHT).fill(null);
  for (const seat of [0, 1]) {
    const edge = seat ? WIDTH - 1 : 0;
    const inner = seat ? WIDTH - 2 : 1;
    board[HOMES[seat]] = { seat, major: true };
    for (const cell of [WIDTH + inner, 2 * WIDTH + inner, 3 * WIDTH + edge]) {
      board[cell] = { seat, major: false };
    }
  }
  return board;
}

function newRound(number, starter) {
  return {
    number, starter, phase: 'setup', board: initialBoard(),
    hands: [null, null], cycles: [0, 0], cursor: [0, 0],
    turn: starter, controller: starter, deadline: null, step: 0,
    played: 0, last: null, winner: null, reason: null, next: [false, false]
  };
}

export function newMatch(starter = randomInt(2)) {
  return { id: randomUUID(), score: [0, 0], resetVotes: [false, false], round: newRound(1, starter) };
}

function active(round, seat) {
  return round.phase === 'setup' ? null : (round.hands[seat]?.[round.cursor[seat]] ?? null);
}

function orderSize(round, seat) {
  return round.cycles[seat] === 0 && round.starter !== seat ? 4 : CARDS.length;
}

function legalMoves(round) {
  const card = active(round, round.turn);
  if (card === null) return [];
  const moves = [];
  const offsets = cardOffsets(card, round.turn);
  round.board.forEach((piece, from) => {
    if (piece?.seat !== round.turn) return;
    for (const [dr, dc] of offsets) {
      const row = Math.floor(from / WIDTH) + dr;
      const col = from % WIDTH + dc;
      if (row < 0 || row >= HEIGHT || col < 0 || col >= WIDTH) continue;
      const to = row * WIDTH + col;
      if (round.board[to]?.seat !== piece.seat) moves.push({ from, to });
    }
  });
  return moves;
}

export function view(room, seat, now = Date.now()) {
  if (room.players.length === 2) advanceClock(room.match, now);
  const { id, score, resetVotes, round } = room.match;
  const { number, starter, phase, board, cycles, turn, controller, deadline, step, last, winner, reason, next } = round;
  return {
    id, score, resetVotes, number, starter, phase, board, turn, controller, deadline, step, last, winner, reason, next,
    code: room.code, seat, players: room.players.map(player => player.name), now,
    activeCards: [active(round, 0), active(round, 1)],
    ready: round.hands.map(Boolean),
    remaining: round.hands.map((hand, index) => hand ? hand.length - round.cursor[index] : 0),
    orderSize: orderSize(round, seat), cycle: cycles[seat],
    legal: phase === 'move' && controller === seat ? legalMoves(round) : []
  };
}

export function play(room, seat, action, now = Date.now()) {
  if (room.players.length < 2) return 'Prima invita un avversario.';
  const match = room.match;
  if (action.id !== match.id) return 'La partita è cambiata.';
  if (action.type === 'reset') {
    if (typeof action.vote !== 'boolean') return 'Conferma non valida.';
    match.resetVotes[seat] = action.vote;
    if (match.resetVotes.every(Boolean)) room.match = newMatch();
    return;
  }

  advanceClock(match, now);
  const round = match.round;
  if (action.round !== round.number) return 'Il round è cambiato.';
  if (action.type === 'next' && round.phase === 'between') {
    round.next[seat] = true;
    if (round.next.every(Boolean)) match.round = newRound(round.number + 1, 1 - round.starter);
    return;
  }
  if (action.type === 'order') {
    const canOrder = round.phase === 'setup' || (round.phase === 'refill' && round.turn === seat);
    if (!canOrder || round.hands[seat] || action.cycle !== round.cycles[seat]) return 'La sequenza è già chiusa.';
    const { cards } = action;
    if (!Array.isArray(cards) || cards.length !== orderSize(round, seat) ||
        new Set(cards).size !== cards.length ||
        !cards.every(card => Number.isInteger(card) && card >= 0 && card < CARDS.length)) {
      return 'Scegli carte diverse nell’ordine in cui vuoi usarle.';
    }
    lockOrder(match, seat, cards, now);
    return;
  }
  if (action.type === 'move' && round.phase === 'move' && round.controller === seat && action.step === round.step) {
    const move = legalMoves(round).find(move => move.from === action.from && move.to === action.to);
    if (!move) return 'Scegli una delle destinazioni consentite.';
    resolveMove(match, move, now);
    return;
  }
  return 'In questo momento questa azione non è disponibile.';
}

function lockOrder(match, seat, cards, now) {
  const round = match.round;
  round.hands[seat] = cards;
  if (round.phase === 'setup') {
    if (round.hands.every(Boolean)) startTurn(match, round.starter, now);
  } else {
    startTurn(match, 1 - seat, now);
  }
}

function startTurn(match, seat, now) {
  const round = match.round;
  round.phase = 'move';
  round.turn = seat;
  round.controller = seat;
  round.step++;
  round.deadline = now + MOVE_TIME;
  if (legalMoves(round).length === 0) resolveMove(match, null, now);
}

function finish(match, winner, reason) {
  const { round } = match;
  match.score[winner]++;
  round.phase = match.score[winner] === 2 ? 'finished' : 'between';
  round.winner = winner;
  round.reason = reason;
  round.deadline = null;
}

function resolveMove(match, move, now) {
  const round = match.round;
  const seat = round.turn;
  const opponent = 1 - seat;
  round.last = move ? { ...move, seat } : { seat };
  if (move) {
    const piece = round.board[move.from];
    const taken = round.board[move.to];
    round.board[move.from] = null;
    round.board[move.to] = piece;
    if (taken?.major) return finish(match, seat, 'capture');
    if (piece.major && move.to === HOMES[opponent]) return finish(match, seat, 'home');
  }

  round.played++;
  if (round.played === MAX_TURNS) {
    const pieces = [0, 0];
    round.board.forEach(piece => { if (piece) pieces[piece.seat]++; });
    const winner = pieces[0] === pieces[1] ? 1 - round.starter : Number(pieces[1] > pieces[0]);
    return finish(match, winner, 'limit');
  }

  if (++round.cursor[seat] === round.hands[seat].length) {
    round.hands[seat] = null;
    round.cursor[seat] = 0;
    round.cycles[seat]++;
    round.phase = 'refill';
    round.deadline = now + ORDER_TIME;
    return;
  }
  startTurn(match, opponent, now);
}

function advanceClock(match, now) {
  const round = match.round;
  if (round.deadline === null || now < round.deadline) return;

  if (round.phase === 'refill') {
    lockOrder(match, round.turn, CARDS.map((_, index) => index), now);
  } else if (round.controller === round.turn && now < round.deadline + TAKEOVER_TIME) {
    round.controller = 1 - round.turn;
    round.step++;
    round.deadline += TAKEOVER_TIME;
  } else {
    resolveMove(match, legalMoves(round)[0] ?? null, now);
  }
}
