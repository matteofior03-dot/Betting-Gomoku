import { randomInt, randomUUID } from 'node:crypto';

import { readFileSync } from 'node:fs';

const catalog = JSON.parse(readFileSync(new URL('./node_modules/flag-icons/country.json', import.meta.url), 'utf8'));
export const FLAGS = catalog.filter(flag => flag.iso || flag.code === 'xk').map(flag => flag.code);
const flagCodes = new Set(FLAGS);

// The 4x3 assets in flag-icons 7.6.0 share these designs. Keep minor
// differences in shades and proportions from becoming a separate choice.
const equivalentFlags = [
  ['no', 'bv', 'sj'],
  ['fr', 'bl', 'gf', 'gp', 'mf', 'pm', 're', 'wf', 'yt'],
  ['au', 'hm'],
  ['us', 'um'],
  ['gb', 'sh'],
  ['nl', 'bq'],
  ['id', 'mc'],
  ['ro', 'td']
];
const designByCode = new Map(equivalentFlags.flatMap(group => group.map(code => [code, group[0]])));
const design = code => designByCode.get(code) ?? code;

const SIMILAR_FLAGS = [
  'id mc pl sg mt', 'nl lu py hr si sk ru rs', 'ro td ad md be', 'ci ie it mx fr',
  'at lv lb pe ca', 'bh qa', 'au nz fj tv ck nu pn', 'gb ai bm vg ky ms sh tc',
  'dk no se fi is fo ax', 'ee lt lv am', 'co ec ve', 'ar uy sv hn ni gt',
  'cr th kp', 'cu pr cz ph', 'eg iq sy ye sd ps jo ae kw', 'sn ml gn cm bo bj tg',
  'gh cm bf gw', 'ga rw sl', 'de be ug', 'tz cd cg sc', 'ke ss mw', 'vu za mz zw',
  'zm zw mz', 'mu et gh', 'in ne ir tj hu bg', 'bd jp pw la kr', 'tr tn ma dz pk',
  'cn vn tw hk', 'my us lr', 'kh th la kp', 'np bt lk', 'sm va cy', 'ba xk',
  'as ws to tk', 'fm mh nr pw so', 'ki ag dm lc vc', 'bb bs aw cw bq', 'gd kn gy sr',
  'ch ge dk', 'al me mk', 'kg kz uz tm', 'az uz tm', 'af sa', 'bt lk mm'
].map(group => group.split(' '));
const ROUNDS = 3;
const PICKS = 5;
const COUNTDOWN = 3_000;
const STUDY = 30_000;
const PAUSE = 5_000;
const GUESS = 60_000;

function randomOrder(values) {
  const order = [...values];
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function makeRound(number, used, seats) {
  const designs = new Set(used);
  const deck = randomOrder(FLAGS).filter(code => {
    if (designs.has(design(code))) return false;
    designs.add(design(code));
    return true;
  });
  const similarTo = code => [...new Set(SIMILAR_FLAGS.filter(group => group.some(candidate => design(candidate) === design(code))).flat())]
    .filter(candidate => flagCodes.has(candidate) && design(candidate) !== design(code));
  const sequence = deck.slice(0, 10);
  if (!sequence.some(code => similarTo(code).length)) {
    const featured = deck.slice(10).find(code => similarTo(code).length);
    if (featured) sequence[randomInt(sequence.length)] = featured;
  }
  const excluded = new Set(sequence.map(design));
  const ranked = randomOrder(sequence);
  const featured = ranked.find(code => similarTo(code).some(candidate => !excluded.has(design(candidate))));
  const correct = featured ? [featured, ...ranked.filter(code => code !== featured).slice(0, PICKS - 1)] : ranked.slice(0, PICKS);
  const decoys = [];
  function addDecoy(code) {
    if (excluded.has(design(code)) || decoys.length === 20) return;
    excluded.add(design(code));
    decoys.push(code);
  }
  for (const target of correct) {
    randomOrder(similarTo(target)).filter(code => !excluded.has(design(code))).slice(0, 3).forEach(addDecoy);
  }
  randomOrder(FLAGS).forEach(addDecoy);
  const choices = randomOrder([...correct, ...decoys]);
  const preload = randomOrder([...sequence, ...decoys]);
  // Neither a flag nor another code with the same design returns in a later study set.
  sequence.forEach(code => used.add(design(code)));
  return {
    number, sequence, correct, choices, preload, phase: 'ready', startAt: null, deadline: null,
    ready: Array(seats).fill(false), submitted: Array(seats).fill(false),
    selections: Array.from({length: seats}, () => []), earned: null
  };
}

export function newMatch(mode) {
  const seats = mode === 'solo' ? 1 : 2;
  const used = new Set();
  return {
    id: randomUUID(), seats, used, totals: Array(seats).fill(0), resetVotes: Array(seats).fill(false),
    round: makeRound(1, used, seats)
  };
}

export function playerLimit(match) {
  return match.seats;
}

function closeRound(match) {
  const { round } = match;
  round.earned = round.selections.map(picks => picks.filter(code => round.correct.includes(code)).length);
  match.totals = match.totals.map((total, seat) => total + round.earned[seat]);
  round.phase = round.number === ROUNDS ? 'finished' : 'result';
  round.deadline = null;
}

function tick(match, now) {
  const { round } = match;
  if (round.startAt === null || round.deadline === null) return;
  const selectionStart = round.startAt + STUDY + PAUSE;
  if (now >= selectionStart + GUESS) return closeRound(match);
  if (now >= selectionStart) {
    round.phase = 'guess';
    round.deadline = selectionStart + GUESS;
  } else if (now >= round.startAt + STUDY) {
    round.phase = 'pause';
    round.deadline = selectionStart;
  } else if (now >= round.startAt) {
    round.phase = 'study';
    round.deadline = round.startAt + STUDY;
  }
}

export function view(room, seat, now = Date.now()) {
  const match = room.match;
  tick(match, now);
  const { round } = match;
  const reveal = round.phase === 'result' || round.phase === 'finished';
  return {
    id: match.id, seats: match.seats, number: round.number, phase: round.phase, startAt: round.startAt,
    deadline: round.deadline, now, code: room.code, seat,
    players: room.players.map(player => player.name),
    totals: match.totals, earned: round.earned, resetVotes: match.resetVotes,
    preload: round.phase === 'ready' ? round.preload : [],
    ready: round.ready, submitted: round.submitted, ownSelection: round.selections[seat],
    sequence: ['countdown','study'].includes(round.phase) ? round.sequence : [],
    choices: round.phase === 'guess' || reveal ? round.choices : [],
    correct: reveal ? round.correct : [],
    selections: reveal ? round.selections : null
  };
}

export function play(room, seat, action, now = Date.now()) {
  const match = room.match;
  if (room.players.length !== match.seats) return 'La stanza è ancora in attesa.';
  if (action.id !== match.id) return 'La partita è cambiata.';
  tick(match, now);
  if (action.type === 'reset') {
    if (typeof action.vote !== 'boolean') return 'Scelta non valida.';
    match.resetVotes[seat] = action.vote;
    if (match.resetVotes.every(Boolean)) room.match = newMatch(match.seats === 1 ? 'solo' : 'duel');
    return;
  }
  const { round } = match;
  if (action.round !== round.number) return 'Il round è cambiato.';
  if (action.type === 'ready' && round.phase === 'ready') {
    round.ready[seat] = true;
    if (round.ready.every(Boolean)) {
      round.phase = 'countdown';
      round.startAt = now + COUNTDOWN;
      round.deadline = round.startAt;
    }
    return;
  }
  if (action.type === 'next' && round.phase === 'result') {
    round.ready[seat] = false;
    if (round.ready.every(ready => !ready)) match.round = makeRound(round.number + 1, match.used, match.seats);
    return;
  }
  if (round.phase !== 'guess' || round.submitted[seat]) return 'Le scelte di questo round sono già chiuse.';
  if (action.type !== 'pick' && action.type !== 'confirm') return 'Azione non disponibile.';
  const { picks } = action;
  if (!Array.isArray(picks) || picks.length > PICKS || new Set(picks).size !== picks.length ||
      !picks.every(code => round.choices.includes(code))) return 'Seleziona al massimo cinque bandiere diverse.';
  round.selections[seat] = picks;
  if (action.type === 'confirm') {
    round.submitted[seat] = true;
    if (round.submitted.every(Boolean)) closeRound(match);
  }
}
