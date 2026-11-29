export const WIDTH = 7;
export const HEIGHT = 5;
export const HOMES = [14, 20];

export const CARDS = [
  { name: 'Marcia', description: 'Un passo in linea retta.', offsets: [[-1,0],[1,0],[0,-1],[0,1]] },
  { name: 'Lancia', description: 'Un passo in diagonale o due in avanti.', offsets: [[-1,-1],[-1,1],[1,-1],[1,1],[0,2]] },
  { name: 'Staffetta', description: 'Due passi di lato o un passo avanti o indietro.', offsets: [[-2,0],[2,0],[0,-1],[0,1]] },
  { name: 'Spinta', description: 'Due in avanti, oppure una casella di lato e due avanti o indietro.', offsets: [[0,2],[-1,2],[1,2],[-1,-2],[1,-2]] },
  { name: 'Varco', description: 'Due in diagonale oppure un passo in verticale.', offsets: [[-2,-2],[-2,2],[2,-2],[2,2],[-1,0],[1,0]] }
];

export function cardOffsets(card, seat) {
  const direction = seat === 0 ? 1 : -1;
  return CARDS[card].offsets.map(([row, col]) => [row, col * direction]);
}
