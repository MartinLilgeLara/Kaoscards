import { BoardCell, BotProfile, CardData, PlayerColor } from '../types/game';
import { resolveLinearCaptures } from './gameEngine';

export interface BotMoveDecision {
  cardIndex: number;
  card: CardData;
  cellIndex: number;
  simulatedThinkMs: number;
}

interface CandidateMove {
  cardIndex: number;
  card: CardData;
  cellIndex: number;
  score: number;
}

const CORNERS = new Set([0, 2, 6, 8]);

function getAvailableMoves(
  board: (BoardCell | null)[],
  cards: CardData[],
  usedIndices: number[]
): { cardIndex: number; card: CardData; cellIndex: number }[] {
  const moves: { cardIndex: number; card: CardData; cellIndex: number }[] = [];
  for (let cardIndex = 0; cardIndex < cards.length; cardIndex++) {
    if (usedIndices.includes(cardIndex)) continue;
    for (let cellIndex = 0; cellIndex < 9; cellIndex++) {
      if (board[cellIndex] === null) {
        moves.push({ cardIndex, card: cards[cardIndex], cellIndex });
      }
    }
  }
  return moves;
}

function evaluateEdgeSafety(
  board: (BoardCell | null)[],
  idx: number,
  card: CardData
): number {
  const row = Math.floor(idx / 3);
  const col = idx % 3;
  let safety = 0;

  const edges = [
    { open: row > 0 && board[idx - 3] === null, val: card.stats.north },
    { open: row < 2 && board[idx + 3] === null, val: card.stats.south },
    { open: col > 0 && board[idx - 1] === null, val: card.stats.west },
    { open: col < 2 && board[idx + 1] === null, val: card.stats.east },
  ];

  for (const e of edges) {
    if (!e.open) {
      safety += 12;
    } else if (e.val >= 8) {
      safety += 10;
    } else if (e.val <= 3) {
      safety -= 15;
    }
  }

  return safety;
}

function minimax(
  board: (BoardCell | null)[],
  botCards: CardData[],
  botUsed: number[],
  humanCards: CardData[],
  humanUsed: number[],
  depth: number,
  alpha: number,
  beta: number,
  isMaximizing: boolean
): number {
  const totalPlayed = botUsed.length + humanUsed.length;
  if (depth === 0 || totalPlayed >= 9) {
    const botCount = board.filter((c) => c?.owner === 'RED').length;
    const humanCount = board.filter((c) => c?.owner === 'BLUE').length;
    return (botCount - humanCount) * 100;
  }

  const activeOwner: PlayerColor = isMaximizing ? 'RED' : 'BLUE';
  const moves = getAvailableMoves(
    board,
    isMaximizing ? botCards : humanCards,
    isMaximizing ? botUsed : humanUsed
  );

  if (isMaximizing) {
    let maxEval = -Infinity;
    for (const m of moves) {
      const tempBoard = [...board];
      tempBoard[m.cellIndex] = { card: m.card, owner: activeOwner };
      const { nextBoard } = resolveLinearCaptures(
        tempBoard,
        m.cellIndex,
        m.card,
        activeOwner
      );

      const evalScore = minimax(
        nextBoard,
        botCards,
        [...botUsed, m.cardIndex],
        humanCards,
        humanUsed,
        depth - 1,
        alpha,
        beta,
        false
      );
      maxEval = Math.max(maxEval, evalScore);
      alpha = Math.max(alpha, evalScore);
      if (beta <= alpha) break;
    }
    return maxEval;
  } else {
    let minEval = Infinity;
    for (const m of moves) {
      const tempBoard = [...board];
      tempBoard[m.cellIndex] = { card: m.card, owner: activeOwner };
      const { nextBoard } = resolveLinearCaptures(
        tempBoard,
        m.cellIndex,
        m.card,
        activeOwner
      );

      const evalScore = minimax(
        nextBoard,
        botCards,
        botUsed,
        humanCards,
        [...humanUsed, m.cardIndex],
        depth - 1,
        alpha,
        beta,
        true
      );
      minEval = Math.min(minEval, evalScore);
      beta = Math.min(beta, evalScore);
      if (beta <= alpha) break;
    }
    return minEval;
  }
}

export function decideBotMove(params: {
  board: (BoardCell | null)[];
  botCards: CardData[];
  botUsedIndices: number[];
  humanCards: CardData[];
  humanUsedIndices: number[];
  profile: BotProfile;
}): BotMoveDecision {
  const {
    board,
    botCards,
    botUsedIndices,
    humanCards,
    humanUsedIndices,
    profile,
  } = params;
  const rawMoves = getAvailableMoves(board, botCards, botUsedIndices);

  const minMs = profile.think_time_min_ms ?? 800;
  const maxMs = profile.think_time_max_ms ?? 1800;
  const simulatedThinkMs =
    Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;

  if (rawMoves.length === 1) {
    return { ...rawMoves[0], simulatedThinkMs: Math.min(simulatedThinkMs, 600) };
  }

  // Pré-calcula capturas imediatas e ordena para acelerar poda Alpha-Beta
  const preEvaluated = rawMoves
    .map((m) => {
      const tempBoard = [...board];
      tempBoard[m.cellIndex] = { card: m.card, owner: 'RED' };
      const { nextBoard, flipped } = resolveLinearCaptures(
        tempBoard,
        m.cellIndex,
        m.card,
        'RED'
      );
      return { ...m, nextBoard, flipped };
    })
    .sort((a, b) => b.flipped.length - a.flipped.length);

  const emptySlots = board.filter((c) => c === null).length;

  const scoredMoves: CandidateMove[] = preEvaluated.map((m) => {
    let score = 0;

    switch (profile.algorithm) {
      case 'random_pure':
        score = Math.random() * 100;
        break;

      case 'greedy_flips':
        score = m.flipped.length * 100 + Math.random() * 10;
        break;

      case 'corner_defender':
        score =
          m.flipped.length * 45 +
          (CORNERS.has(m.cellIndex) ? 55 : 0) +
          evaluateEdgeSafety(m.nextBoard, m.cellIndex, m.card) +
          Math.random() * 8;
        break;

      case 'minimax_d3':
      default: {
        // Profundidade adaptativa: evita travar a thread JS nos turnos iniciais
        const dynamicDepth = emptySlots >= 7 ? 1 : emptySlots >= 5 ? 2 : 3;

        score =
          minimax(
            m.nextBoard,
            botCards,
            [...botUsedIndices, m.cardIndex],
            humanCards,
            humanUsedIndices,
            dynamicDepth,
            -Infinity,
            Infinity,
            false
          ) +
          m.flipped.length * 15;
        break;
      }
    }

    return {
      cardIndex: m.cardIndex,
      card: m.card,
      cellIndex: m.cellIndex,
      score,
    };
  });

  scoredMoves.sort((a, b) => b.score - a.score);

  let chosen = scoredMoves[0];
  if (
    scoredMoves.length > 1 &&
    Math.random() < Number(profile.mistake_chance ?? 0)
  ) {
    const poolSize = Math.min(3, scoredMoves.length);
    const suboptimalIdx = Math.floor(Math.random() * (poolSize - 1)) + 1;
    chosen = scoredMoves[suboptimalIdx];
  }

  return {
    cardIndex: chosen.cardIndex,
    card: chosen.card,
    cellIndex: chosen.cellIndex,
    simulatedThinkMs,
  };
}