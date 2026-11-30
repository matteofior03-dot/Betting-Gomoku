import { randomInt, randomUUID } from 'node:crypto';

const LETTERS = 'ABCDEFGHIJ';
const LAYOUTS = [
  [[8, 0, 8]],
  [[8, 0, 9]],
  [[9, 0, 9]],
  [[4, 0, 5], [5, 0, 9]],
  [[3, 0, 9], [6, 1, 7]],
  [[3, 0, 6], [3, 0, 8], [3, 0, 9]],
  [[2, 1, 7], [5, 0, 9], [2, 1, 7]]
];
const TURN_MS = 180_000;
const PROOF_MS = 300_000;
const MIN_LENGTH = 6;
let previousGrid;

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function generateGrid() {
  // Each band is [rows, first column, columns]. Its serpentine walk stays inside the shape.
  const bands = LAYOUTS[randomInt(LAYOUTS.length)];
  const columns = Math.max(...bands.map(([, left, span]) => left + span));
  const rows = bands.reduce((sum, [count]) => sum + count, 0);
  const transpose = randomInt(2) === 1;
  const [width, height] = transpose ? [rows, columns] : [columns, rows];
  const flipX = randomInt(2) === 1;
  const flipY = randomInt(2) === 1;
  const blocked = new Set(Array.from({ length: width * height }, (_, cell) => cell));
  const paths = [];
  let top = 0;
  for (const [count, left, span] of bands) {
    const walk = [];
    for (let line = 0; line < count; line++) {
      for (let step = 0; step < span; step++) {
        const row = top + line;
        const col = left + (line % 2 ? span - step - 1 : step);
        const [x, y] = transpose ? [row, col] : [col, row];
        const cell = (flipY ? height - y - 1 : y) * width + (flipX ? width - x - 1 : x);
        walk.push(cell);
        blocked.delete(cell);
      }
    }
    top += count;

    const lengths = Array(Math.floor(walk.length / MIN_LENGTH)).fill(MIN_LENGTH);
    for (let extra = walk.length % MIN_LENGTH; extra > 0; extra--) lengths[randomInt(lengths.length)]++;
    let start = 0;
    for (const length of lengths) {
      paths.push(walk.slice(start, start + length));
      start += length;
    }
  }
  // Every silhouette has room for ten disjoint paths. Only their starting tiles are revealed.
  const board = Array(width * height).fill(null);
  shuffle(paths);
  const reveal = randomInt(4);
  const labels = shuffle([...LETTERS]);
  for (let index = 0; index < reveal; index++) {
    board[paths[index][0]] = labels[index];
    if (index === 0 || randomInt(2)) board[paths[index].at(-1)] = labels[index];
  }
  return { width, height, blocked: [...blocked], board };
}

function roundFor(number, starter, used) {
  let grid, key;
  do {
    grid = generateGrid();
    key = JSON.stringify([grid.width, grid.height, grid.blocked]);
  } while (key === previousGrid || used.has(key));
  previousGrid = key;
  used.add(key);
  return {
    ...grid, number, turn: starter, opening: true, last: null, moves: 0,
    phase: 'place', deadline: null,
    proof: [], stock: Object.fromEntries([...LETTERS].map(letter => [letter, 2])), winner: null, reason: null
  };
}

export function newMatch() {
  const used = new Set();
  return { id: randomUUID(), score: [0, 0], resetVotes: [false, false], used, round: roundFor(1, randomInt(2), used) };
}

export function view(room, seat, now = Date.now()) {
  if (room.players.length === 2) tick(room.match, now);
  const { id, round, score, resetVotes } = room.match;
  return {
    ...round, id, score, resetVotes, now, seat, code: room.code,
    players: room.players.map(player => player.name)
  };
}

function finish(match, winner, reason) {
  const round = match.round;
  match.score[winner]++;
  round.winner = winner;
  round.reason = reason;
  round.deadline = null;
  round.phase = match.score[winner] === 3 ? 'finished' : 'between';
}

function tick(match, now) {
  const round = match.round;
  if (round.phase === 'place' && round.deadline === null) round.deadline = now + TURN_MS;
  if (round.deadline !== null && now >= round.deadline) {
    finish(match, 1 - round.turn, round.phase === 'proof' ? 'proof-time' : 'turn-time');
  }
}

function startProof(round, now) {
  round.phase = 'proof';
  round.turn = round.last;
  round.deadline = now + PROOF_MS;
}

export function play(room, seat, action, now = Date.now()) {
  if (room.players.length < 2) return 'Prima invita un avversario.';
  const match = room.match;
  if (action.id !== match.id) return 'La partita è cambiata.';
  if (action.type === 'reset') {
    if (typeof action.vote !== 'boolean') return 'Scelta non valida.';
    match.resetVotes[seat] = action.vote;
    if (match.resetVotes.every(Boolean)) room.match = newMatch();
    return;
  }

  tick(match, now);
  const round = match.round;
  if (round.number !== action.round) return 'Il round è cambiato.';
  if (action.type === 'next' && round.phase === 'between' && seat === 1 - round.winner) {
    if (action.starter !== 0 && action.starter !== 1) return 'Scegli chi apre il round.';
    match.round = roundFor(round.number + 1, action.starter, match.used);
    tick(match, now);
    return;
  }
  if (seat !== round.turn || action.moves !== round.moves) return 'Il turno è cambiato.';
  if (round.phase === 'place' && action.type === 'place') return place(round, action.tiles, now);
  if (round.phase === 'place' && action.type === 'challenge' && round.last !== null) {
    startProof(round, now);
    return;
  }
  if (round.phase === 'proof' && action.type === 'surrender') {
    finish(match, 1 - seat, 'surrender');
    return;
  }
  if (round.phase === 'proof' && action.type === 'proof') {
    const error = validateProof(round, action.paths);
    if (error) return error;
    round.proof = action.paths;
    finish(match, seat, 'proof');
    return;
  }
  return 'Azione non disponibile.';
}

function cellValid(round, cell) {
  return Number.isInteger(cell) && cell >= 0 && cell < round.board.length && !round.blocked.includes(cell);
}

function countsFor(board) {
  const counts = Object.fromEntries([...LETTERS].map(letter => [letter, 0]));
  for (const letter of board) if (letter !== null) counts[letter]++;
  return counts;
}

function place(round, tiles, now) {
  const count = round.opening ? 1 : 2;
  if (!Array.isArray(tiles) || tiles.length !== count) return `Piazza ${count} pedine.`;
  const counts = countsFor(round.board);
  const cells = new Set();
  const stock = { ...round.stock };
  for (const tile of tiles) {
    if (!tile || !cellValid(round, tile.cell) || round.board[tile.cell] !== null || cells.has(tile.cell)) {
      return 'Scegli caselle libere e distinte.';
    }
    if (typeof tile.letter !== 'string' || tile.letter.length !== 1 ||
        !LETTERS.includes(tile.letter) || counts[tile.letter] >= 2 || stock[tile.letter] === 0) {
      return 'Puoi avere al massimo due pedine della stessa lettera sulla griglia.';
    }
    cells.add(tile.cell);
    counts[tile.letter]++;
    stock[tile.letter]--;
  }
  for (const {cell, letter} of tiles) round.board[cell] = letter;
  round.stock = stock;
  round.last = round.turn;
  round.turn = 1 - round.turn;
  round.opening = false;
  round.moves++;
  round.deadline = now + TURN_MS;
  const remaining = [...LETTERS].reduce((total, letter) => total + Math.min(stock[letter], 2 - counts[letter]), 0);
  const empty = round.board.filter(cell => cell === null).length - round.blocked.length;
  if (remaining < 2 || empty < 2) startProof(round, now);
}

export function validateProof(round, paths) {
  const counts = countsFor(round.board);
  const relevant = Object.keys(counts).filter(letter => counts[letter] > 0);
  if (!Array.isArray(paths) || paths.length !== relevant.length) return 'Collega tutte le lettere presenti sulla griglia.';
  const covered = new Set();
  const linked = new Set();
  for (const path of paths) {
    if (!path || !relevant.includes(path.letter) || linked.has(path.letter) ||
        !Array.isArray(path.cells) || path.cells.length < MIN_LENGTH || path.cells.length > round.board.length) {
      return 'Serve un percorso di almeno sei caselle per ogni lettera presente.';
    }
    const { letter, cells } = path;
    if (!cellValid(round, cells[0]) || !cellValid(round, cells.at(-1)) || round.board[cells[0]] !== letter) {
      return 'Ogni percorso deve partire da una pedina della sua coppia.';
    }
    const last = round.board[cells.at(-1)];
    if (last !== (counts[letter] === 1 ? null : letter)) {
      return 'Concludi sulla pedina gemella oppure su una casella libera per la coppia incompleta.';
    }
    for (const [index, cell] of cells.entries()) {
      if (!cellValid(round, cell)) return 'Il percorso deve restare dentro la sagoma.';
      if (covered.has(cell)) return 'I percorsi devono usare caselle distinte.';
      if (index > 0 && !adjacent(cell, cells[index - 1], round.width)) return 'Muoviti solo in orizzontale o verticale su caselle adiacenti.';
      if (index > 0 && index < cells.length - 1 && round.board[cell] !== null) return 'Un percorso non può passare sopra altre pedine.';
      covered.add(cell);
    }
    linked.add(letter);
  }
}

function adjacent(a, b, width) {
  return Math.abs(Math.floor(a / width) - Math.floor(b / width)) + Math.abs(a % width - b % width) === 1;
}
