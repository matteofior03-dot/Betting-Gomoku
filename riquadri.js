import { randomInt, randomUUID } from 'node:crypto';

const ROUND_MS = 300_000;
const ANSWER_MS = 10_000;
const REVIEW_MS = 20_000;
const SIZES = [[3,4],[4,3],[4,4],[4,5],[5,4],[5,5],[5,6],[6,5],[6,6],[5,7],[7,5],[6,7],[7,6]];

export function rectanglesBySum(board, width, height) {
  const stride = width + 1;
  const sums = Array(stride * (height + 1)).fill(0);
  for (let y = 1; y <= height; y++) {
    for (let x = 1; x <= width; x++) {
      const i = y * stride + x;
      sums[i] = board[(y - 1) * width + x - 1] + sums[i - 1] + sums[i - stride] - sums[i - stride - 1];
    }
  }
  const bySum = new Map();
  for (let top = 0; top < height; top++) {
    for (let bottom = top + 1; bottom <= height; bottom++) {
      for (let left = 0; left < width; left++) {
        for (let right = left + 1; right <= width; right++) {
          const sum = sums[bottom * stride + right] - sums[top * stride + right] -
            sums[bottom * stride + left] + sums[top * stride + left];
          if (!bySum.has(sum)) bySum.set(sum, []);
          bySum.get(sum).push([top, left, bottom - 1, right - 1]);
        }
      }
    }
  }
  return bySum;
}

function gridFor(round, used) {
  for (;;) {
    const options = SIZES.filter(([w,h]) => {
      const area = w*h;
      return round <= 2 ? area <= 25 : area >= 16;
    });
    const [width,height] = options[randomInt(options.length)];
    const values = randomInt(6);
    const scale = randomInt(2,6);
    const polarity = randomInt(2) ? 1 : -1;
    const board = Array.from({length:width*height}, (_, i) => {
      switch (values) {
        case 0: return randomInt(1,12);
        case 1: return randomInt(-7,9);
        case 2: return randomInt(3) ? randomInt(-8,10) : 0;
        case 3: return randomInt(1,6) * scale + 1;
        case 4: return randomInt(1,16) * ((i % width + Math.floor(i / width)) % 2 ? polarity : -polarity);
        default: return randomInt(2) ? randomInt(1,4) : randomInt(7,19);
      }
    });
    const key = JSON.stringify([width,height,board]);
    if (used.has(key)) continue;
    const choices = [...rectanglesBySum(board,width,height)].filter(([sum, rectangles]) =>
      Math.abs(sum) <= 180 && rectangles.length >= 2 && rectangles.length <= (round <= 2 ? 8 : 14) &&
      rectangles.some(([top,left,bottom,right]) => top !== bottom || left !== right));
    if (!choices.length) continue;
    const [target, solution] = choices[randomInt(choices.length)];
    used.add(key);
    return {width,height,board,target,solution};
  }
}

function makeRound(number, used, seats) {
  return {
    number, ...gridFor(number, used), phase:'ready', deadline:null, buzzer:null, answerUntil:null,
    locked:Array(seats).fill(false), ready:Array(seats).fill(false), replies:Array(seats).fill(null), winner:null, reason:null
  };
}

export function newMatch(mode) {
  const seats = mode === 'solo' ? 1 : 2;
  const used = new Set();
  return {
    id:randomUUID(), used, seats, score:Array(seats).fill(0),
    resetVotes:Array(seats).fill(false), round:makeRound(1,used,seats)
  };
}

export function playerLimit(match) {
  return match.seats;
}

function finish(match, winner, reason, now) {
  const {round} = match;
  if (winner !== null) match.score[winner]++;
  round.winner = winner;
  round.reason = reason;
  round.buzzer = round.answerUntil = null;
  const done = round.number === 5 || match.score.includes(3);
  round.phase = done ? 'finished' : 'review';
  round.deadline = done ? null : now + REVIEW_MS;
}

function exclude(match, seat, reason, now) {
  const {round} = match;
  round.locked[seat] = true;
  round.buzzer = round.answerUntil = null;
  if (round.locked.every(Boolean)) finish(match, null, reason, now);
}

function nextRound(match, now) {
  match.round = makeRound(match.round.number + 1, match.used, match.seats);
  match.round.phase = 'play';
  match.round.ready.fill(true);
  match.round.deadline = now + ROUND_MS;
}

function tick(match, now) {
  const {round} = match;
  if (round.phase === 'review' && now >= round.deadline) {
    nextRound(match, now);
    return;
  }
  if (round.phase !== 'play') return;
  if (now >= round.deadline) return finish(match, null, 'time', now);
  if (round.buzzer !== null && now >= round.answerUntil) exclude(match, round.buzzer, 'missed', now);
}

export function view(room, seat, now = Date.now()) {
  const match = room.match;
  tick(match, now);
  const {round} = match;
  const reveal = round.phase === 'review' || round.phase === 'finished';
  const {solution, board, target, replies, ...details} = round;
  return {
    ...details, board: round.phase === 'ready' ? [] : board, target: round.phase === 'ready' ? null : target,
    solution:reveal ? solution : [], replies:replies.map((value,index) => reveal || index === seat ? value : null),
    id:match.id, seats:match.seats, score:match.score, resetVotes:match.resetVotes,
    now, seat, code:room.code, players:room.players.map(player => player.name)
  };
}

export function play(room, seat, action, now = Date.now()) {
  if (room.players.length < room.match.seats) return 'Prima invita un avversario.';
  const match = room.match;
  if (action.id !== match.id) return 'La partita è cambiata.';
  tick(match, now);
  if (action.type === 'reset') {
    if (typeof action.vote !== 'boolean') return 'Scelta non valida.';
    match.resetVotes[seat] = action.vote;
    if (match.resetVotes.every(Boolean)) room.match = newMatch(match.seats === 1 ? 'solo' : undefined);
    return;
  }
  const {round} = match;
  if (action.round !== round.number) return 'Il round è cambiato.';
  if (action.type === 'ready' && round.phase === 'ready') {
    round.ready[seat] = true;
    if (round.ready.every(Boolean)) {
      round.phase = 'play';
      round.deadline = now + ROUND_MS;
    }
    return;
  }
  if (action.type === 'next' && round.phase === 'review') {
    round.ready[seat] = false;
    if (round.ready.every(ready => !ready)) nextRound(match, now);
    return;
  }
  if (round.phase !== 'play' || round.locked[seat]) return 'Il tuo tentativo è già chiuso per questo round.';
  if (action.type === 'buzz' && round.buzzer === null) {
    round.buzzer = seat;
    round.answerUntil = Math.min(now + ANSWER_MS, round.deadline);
    return;
  }
  if (action.type === 'answer' && round.buzzer === seat) {
    if (!Number.isSafeInteger(action.value) || action.value < 0) return 'Inserisci un numero intero non negativo.';
    round.replies[seat] = action.value;
    if (action.value === round.solution.length) finish(match, seat, 'correct', now);
    else exclude(match, seat, 'wrong', now);
    return;
  }
  return 'Il pulsante è già occupato o la risposta non è prenotata.';
}
