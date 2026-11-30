import { Board, BoardCell, CardData, PlayedCard, PlayerColor, Position } from '../types/game';

export class GameEngine {
  static createEmptyBoard(): Board {
    return Array.from({ length: 3 }, () => Array<PlayedCard | null>(3).fill(null));
  }

  static processMove(
    currentBoard: Board,
    position: Position,
    card: CardData,
    player: PlayerColor
  ): Board {
    const { row, col } = position;

    if (row < 0 || row > 2 || col < 0 || col > 2) {
      throw new Error('Posição fora do tabuleiro.');
    }

    if (currentBoard[row][col] !== null) {
      throw new Error('Este slot já está ocupado.');
    }

    const newBoard: Board = currentBoard.map((r) => [...r]);
    newBoard[row][col] = { ...card, owner: player };

    const neighbors: {
      r: number;
      c: number;
      attackerStat: number;
      defenderSide: keyof CardData['stats'];
    }[] = [
      { r: row - 1, c: col, attackerStat: card.stats.north, defenderSide: 'south' },
      { r: row + 1, c: col, attackerStat: card.stats.south, defenderSide: 'north' },
      { r: row, c: col + 1, attackerStat: card.stats.east, defenderSide: 'west' },
      { r: row, c: col - 1, attackerStat: card.stats.west, defenderSide: 'east' },
    ];

    for (const neighbor of neighbors) {
      const { r, c, attackerStat, defenderSide } = neighbor;

      if (r >= 0 && r < 3 && c >= 0 && c < 3) {
        const targetCard = newBoard[r][c];

        if (targetCard && targetCard.owner !== player) {
          const defenderStat = targetCard.stats[defenderSide];

          if (attackerStat > defenderStat) {
            newBoard[r][c] = { ...targetCard, owner: player };
          }
        }
      }
    }

    return newBoard;
  }

  static calculateScores(board: Board): Record<PlayerColor, number> {
    const scores: Record<PlayerColor, number> = { BLUE: 0, RED: 0 };

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const slot = board[r][c];
        if (slot) {
          scores[slot.owner] += 1;
        }
      }
    }

    return scores;
  }
  
}
export function resolveLinearCaptures(
  currentBoard: (BoardCell | null)[],
  placedIdx: number,
  placedCard: CardData,
  owner: PlayerColor
): { nextBoard: (BoardCell | null)[]; flipped: number[] } {
  const nextBoard = [...currentBoard];
  const flipped: number[] = [];
  const row = Math.floor(placedIdx / 3);
  const col = placedIdx % 3;

  const checks = [
    { cond: row > 0, target: placedIdx - 3, atk: placedCard.stats.north, defKey: 'south' as const },
    { cond: row < 2, target: placedIdx + 3, atk: placedCard.stats.south, defKey: 'north' as const },
    { cond: col > 0, target: placedIdx - 1, atk: placedCard.stats.west, defKey: 'east' as const },
    { cond: col < 2, target: placedIdx + 1, atk: placedCard.stats.east, defKey: 'west' as const },
  ];

  for (const chk of checks) {
    if (!chk.cond) continue;
    const neighbor = nextBoard[chk.target];
    if (neighbor && neighbor.owner !== owner) {
      if (chk.atk > neighbor.card.stats[chk.defKey]) {
        nextBoard[chk.target] = { ...neighbor, owner };
        flipped.push(chk.target);
      }
    }
  }

  return { nextBoard, flipped };
}
