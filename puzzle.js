import { randomInt, randomUUID } from 'node:crypto';
import { bounds, edges, inspectFigure, overlaps, rotatePiece, translate } from './puzzle-geometria.js';

const colors = ['viola', 'verde', 'ambra'];
const MATCH_DURATION = 15 * 60 * 1000;
const variation = (min, max) => randomInt(min, max + 1);

function boundary(family) {
  const right = family === 0
    ? [[variation(49, 65), -66], [variation(100, 120), -66], [variation(76, 88), -19],
      [variation(106, 127), 24], [variation(60, 76), 56], [variation(48, 58), variation(77, 96)]]
    : family === 1
      ? [[variation(33, 57), -78], [variation(90, 120), -78], [variation(76, 87), -11],
        [variation(107, 127), 31], [variation(70, 88), 69], [variation(32, 50), 64]]
      : [[variation(37, 53), -59], [variation(99, 122), -59], [variation(105, 129), 4],
        [variation(76, 91), 32], [variation(98, 116), 68], [variation(51, 73), 55]];
  const top = family === 2 ? variation(-85, -69) : variation(-112, -93);
  const bottom = family === 0 ? variation(54, 68) : variation(87, 107);
  // Both outer flanks can meet edge to edge in a tempting alternate placement.
  const flank = Math.max(...right.map(([x]) => x)) + variation(1, 5);
  right[2][0] = right[3][0] = flank;
  return [[0, top], ...right, [0, bottom], ...right.toReversed().map(([x, y]) => [-x, y])];
}

function path(points, start, end) {
  return start <= end ? points.slice(start, end + 1) : [...points.slice(start), ...points.slice(0, end + 1)];
}

function partitions(family, hasHole) {
  const outside = boundary(family);
  const cuts = [variation(1, 2), variation(5, 7), variation(9, 11)];
  const hole = [[0, -variation(34, 43)], [variation(22, 34), -15], [variation(19, 32), 20], [0, variation(29, 41)]];
  hole.push([-hole[2][0], 20], [-hole[1][0], -15]);
  const insideCuts = [variation(0, 1), variation(2, 3), variation(4, 5)];
  const junction = [variation(-23, 23), variation(-9, 13)];
  const parts = cuts.map((from, i) => {
    const next = (i + 1) % cuts.length;
    const inner = hasHole ? path(hole, insideCuts[i], insideCuts[next]).toReversed() : [junction];
    return [...path(outside, from, cuts[next]), ...inner];
  });
  return { outside, parts };
}

// A moveable pair must also admit an edge join away from its generated placement.
function hasAlternateJoin(parts) {
  return parts.some((first, index) => parts.slice(index + 1).some(second =>
    edges(first).some(([[x, y], [u, v]]) => edges(second).some(([[a, b], [c, d]]) => {
      const dx = u - x;
      const dy = v - y;
      if (dx * (d - b) !== dy * (c - a) || dx * (c - a) + dy * (d - b) >= 0) return false;
      if (Math.min(Math.hypot(dx, dy), Math.hypot(c - a, d - b)) < 24) return false;
      return [[x - c, y - d], [u - a, v - b]].some(offset =>
        offset.some(Boolean) && !overlaps(first, translate(second, offset)));
    }))));
}

export function makePuzzle(family, hasHole, color, seenOutlines = new Set()) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { outside, parts: raw } = partitions(family, hasHole);
    const [minX, minY, maxX, maxY] = bounds(outside);
    // Compare the outer shape independently of position, scale, color, hole and cuts.
    const outline = outside.map(([x, y]) =>
      [(x - minX) / (maxX - minX), (y - minY) / (maxY - minY)]).join(';');
    if (seenOutlines.has(outline)) continue;
    const parts = raw.map(polygon => {
      const [left, top, right, bottom] = bounds(polygon);
      return {
        piece: polygon.map(([x, y]) => [x - left, y - top]),
        position: [left + 360, top + 206],
        size: [right - left, bottom - top]
      };
    });
    if (parts.some(({ size }) => size[0] < 65 || size[1] < 55 || size[0] > 224 || size[1] > 153)) continue;
    const pieces = parts.map(part => part.piece);
    if (pieces.some(piece => piece.some(([x, y]) =>
      piece.some(([u, v]) => Math.hypot(x - u, y - v) > 224)))) continue;
    if (!inspectFigure(pieces, parts.map(part => part.position)).error && hasAlternateJoin(raw)) {
      // Return only the pieces, in random order. The coordinates of the solved layout are discarded.
      for (let i = pieces.length - 1; i > 0; i--) {
        const swap = randomInt(i + 1);
        [pieces[i], pieces[swap]] = [pieces[swap], pieces[i]];
      }
      seenOutlines.add(outline);
      return { color, pieces: pieces.map(piece => rotatePiece(piece, randomInt(3600) / 10)) };
    }
  }
  throw new Error('Impossibile generare una figura valida.');
}

export function newMatch(capacity) {
  return {
    id: randomUUID(), capacity: Number.isInteger(capacity) && capacity >= 2 && capacity <= 8 ? capacity : 2,
    started: false, startsAt: null, puzzles: [], solved: [], surrendered: [], result: null
  };
}

export function playerLimit(match) {
  return match.started ? match.solved.length : match.capacity;
}

function score(match, seat) {
  const completed = match.solved[seat].filter(Boolean);
  return {
    count: completed.length,
    elapsed: completed.length ? Math.max(...completed.map(puzzle => puzzle.elapsed)) : null
  };
}

function finish(match, now) {
  if (!match.started || match.result) return;
  const expired = now >= match.startsAt + MATCH_DURATION;
  const completedAll = match.solved.some(row => row.every(Boolean));
  const closedAll = match.solved.every((row, seat) =>
    row.every((puzzle, index) => puzzle || match.surrendered[seat][index]));
  if (!expired && !completedAll && !closedAll) return;

  const ranked = match.solved.map((_, seat) => ({ seat, ...score(match, seat) }))
    .sort((a, b) => b.count - a.count || a.elapsed - b.elapsed);
  const [first, second] = ranked;
  match.result = {
    winner: first.count === second.count && first.elapsed === second.elapsed ? null : first.seat,
    reason: expired ? 'time' : 'completed'
  };
}

export function view(room, seat, now = Date.now()) {
  const { match } = room;
  finish(match, now);
  const { id, capacity, startsAt, result, puzzles, solved, surrendered } = match;
  const remaining = startsAt === null ? 0 : Math.max(0, startsAt - now);
  const started = match.started && remaining === 0;
  return {
    code: room.code, id, seat, capacity, started, countdown: Math.ceil(remaining / 1000), now,
    endsAt: started ? startsAt + MATCH_DURATION : null,
    result, puzzles: started ? puzzles : [],
    players: room.players.map((player, i) => ({
      name: player.name, count: solved[i]?.filter(Boolean).length ?? 0,
      elapsed: result ? score(match, i).elapsed : null
    })),
    solved: solved[seat] ?? [], surrendered: surrendered[seat] ?? []
  };
}

export function play(room, seat, action, now = Date.now()) {
  const { match } = room;
  if (action.id !== match.id) return 'La partita è cambiata.';

  if (action.type === 'start') {
    if (seat !== 0 || match.started || room.players.length < 2) return 'Servono almeno due giocatori per iniziare.';
    const familyOffset = randomInt(colors.length);
    const hole = randomInt(colors.length);
    const seenOutlines = new Set();
    match.puzzles = colors.map((color, i) =>
      makePuzzle((i + familyOffset) % colors.length, i === hole, color, seenOutlines));
    match.solved = room.players.map(() => colors.map(() => null));
    match.surrendered = room.players.map(() => colors.map(() => false));
    match.startsAt = now + 3000;
    match.started = true;
    return;
  }
  if (!match.started || now < match.startsAt) return 'La partita non è iniziata.';
  finish(match, now);
  if (match.result) return 'La partita è conclusa.';
  if (action.type !== 'solve' && action.type !== 'surrender') return 'Azione non valida.';
  if (!Number.isInteger(action.index) || action.index < 0 || action.index >= match.puzzles.length) return 'Puzzle non valido.';
  if (match.solved[seat][action.index] || match.surrendered[seat][action.index]) {
    return 'Questa figura è già chiusa.';
  }
  if (action.type === 'surrender') {
    match.surrendered[seat][action.index] = true;
    finish(match, now);
    return;
  }

  const { pieces } = match.puzzles[action.index];
  const angles = action.angles === undefined ? pieces.map(() => 0) : action.angles;
  const result = inspectFigure(pieces, action.positions, angles);
  if (result.error) return result.error;
  match.solved[seat][action.index] = {
    positions: action.positions, angles, axis: result.axis, axisLine: result.axisLine,
    elapsed: now - match.startsAt
  };
  finish(match, now);
}
