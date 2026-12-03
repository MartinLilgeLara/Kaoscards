import random
from dataclasses import dataclass
from typing import List, Optional, Tuple


@dataclass
class Card:
    id: str
    name: str
    north: int
    east: int
    south: int
    west: int


@dataclass
class BoardCell:
    card: Card
    owner: str  # 'BLUE' ou 'RED'


# Pool equilibrado para treino offline
DEFAULT_CARD_POOL: List[Card] = [
    Card("c1", "Recruta", 3, 2, 4, 3),
    Card("c2", "Vigia", 4, 3, 2, 4),
    Card("c3", "Batedor", 5, 4, 3, 2),
    Card("c4", "Lanceiro", 6, 3, 4, 3),
    Card("c5", "Escudeiro", 2, 5, 6, 4),
    Card("c6", "Arqueiro", 5, 6, 2, 5),
    Card("c7", "Piromante", 7, 4, 3, 5),
    Card("c8", "Guardião", 4, 7, 7, 3),
    Card("c9", "Assassino", 8, 5, 3, 6),
    Card("c10", "Paladino", 7, 6, 7, 5),
    Card("c11", "Dragão Menor", 8, 7, 5, 6),
    Card("c12", "Senhor do Caos", 9, 8, 7, 8),
]


def resolve_captures(
    board: List[Optional[BoardCell]],
    placed_idx: int,
    placed_card: Card,
    owner: str,
) -> Tuple[List[Optional[BoardCell]], List[int]]:
    """
    Replica exatamente resolveCaptures (MatchScreen.tsx) e GameEngine.processMove:
    captura adjacente estrita (atk > def), sem Same/Plus/Combo.
    """
    next_board = [
        BoardCell(cell.card, cell.owner) if cell is not None else None
        for cell in board
    ]
    flipped: List[int] = []

    row = placed_idx // 3
    col = placed_idx % 3

    neighbors = [
        (row > 0, placed_idx - 3, placed_card.north, "south"),
        (row < 2, placed_idx + 3, placed_card.south, "north"),
        (col > 0, placed_idx - 1, placed_card.west, "east"),
        (col < 2, placed_idx + 1, placed_card.east, "west"),
    ]

    for has_neighbor, n_idx, attack_val, defense_side in neighbors:
        if not has_neighbor:
            continue
        target = next_board[n_idx]
        if target is None or target.owner == owner:
            continue

        defense_val = getattr(target.card, defense_side)
        if attack_val > defense_val:
            next_board[n_idx] = BoardCell(target.card, owner)
            flipped.append(n_idx)

    return next_board, flipped


class KaosCardsEnv:
    """Ambiente Headless de alta velocidade fiel ao servidor do Kaos Cards."""

    def __init__(self, card_pool: Optional[List[Card]] = None):
        self.card_pool = card_pool or DEFAULT_CARD_POOL
        self.board: List[Optional[BoardCell]] = [None] * 9
        self.blue_deck: List[Card] = []
        self.red_deck: List[Card] = []
        self.blue_used: List[int] = []
        self.red_used: List[int] = []
        self.current_turn: str = "BLUE"
        self.turn_number: int = 1
        self.done: bool = False

    def reset(self, starting_player: str = "BLUE") -> List[float]:
        self.board = [None] * 9
        self.blue_deck = random.sample(self.card_pool, 5)
        self.red_deck = random.sample(self.card_pool, 5)
        self.blue_used = []
        self.red_used = []
        self.current_turn = starting_player
        self.turn_number = 1
        self.done = False
        return self.get_observation(starting_player)

    def get_valid_actions(self, side: str) -> List[int]:
        """Retorna ações válidas no formato action_id = card_idx * 9 + cell_idx (0..44)."""
        used = self.blue_used if side == "BLUE" else self.red_used
        valid: List[int] = []
        for card_idx in range(5):
            if card_idx in used:
                continue
            for cell_idx in range(9):
                if self.board[cell_idx] is None:
                    valid.append(card_idx * 9 + cell_idx)
        return valid

    def step(self, action_id: int) -> Tuple[bool, Optional[str]]:
        if self.done:
            raise RuntimeError("A partida já terminou. Chame reset().")

        card_idx = action_id // 9
        cell_idx = action_id % 9

        side = self.current_turn
        deck = self.blue_deck if side == "BLUE" else self.red_deck
        used = self.blue_used if side == "BLUE" else self.red_used

        if card_idx in used or self.board[cell_idx] is not None:
            raise ValueError(f"Jogada inválida: card={card_idx}, cell={cell_idx}")

        card = deck[card_idx]
        used.append(card_idx)
        self.board[cell_idx] = BoardCell(card, side)
        self.board, _ = resolve_captures(self.board, cell_idx, card, side)

        if self.turn_number >= 9:
            self.done = True
            return True, self.get_winner()

        self.turn_number += 1
        self.current_turn = "RED" if side == "BLUE" else "BLUE"
        return False, None

    def get_scores(self) -> Tuple[int, int]:
        """Conta exclusivamente as 9 cartas no tabuleiro (igual ao match/index.ts)."""
        blue_score = sum(1 for c in self.board if c and c.owner == "BLUE")
        red_score = sum(1 for c in self.board if c and c.owner == "RED")
        return blue_score, red_score

    def get_winner(self) -> str:
        blue_score, red_score = self.get_scores()
        if blue_score > red_score:
            return "BLUE"
        if red_score > blue_score:
            return "RED"
        return "DRAW"

    def get_observation(self, perspective: str) -> List[float]:
        """
        Converte o estado da partida em um vetor de 80 floats normalizados [-1, 1]
        para alimentar a rede neural do agente.
        """
        my_deck = self.blue_deck if perspective == "BLUE" else self.red_deck
        my_used = self.blue_used if perspective == "BLUE" else self.red_used

        obs: List[float] = []

        # 1. Tabuleiro: 9 casas * 6 features = 54 inputs
        for cell in self.board:
            if cell is None:
                obs.extend([0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
            else:
                owner_val = 1.0 if cell.owner == perspective else -1.0
                obs.extend([
                    1.0,
                    owner_val,
                    cell.card.north / 10.0,
                    cell.card.east / 10.0,
                    cell.card.south / 10.0,
                    cell.card.west / 10.0,
                ])

        # 2. Minha mão: 5 cartas * 5 features = 25 inputs
        for idx, card in enumerate(my_deck):
            available = 0.0 if idx in my_used else 1.0
            obs.extend([
                available,
                (card.north / 10.0) * available,
                (card.east / 10.0) * available,
                (card.south / 10.0) * available,
                (card.west / 10.0) * available,
            ])

        # 3. Turno atual normalizado (1 input)
        obs.append(self.turn_number / 9.0)

        return obs