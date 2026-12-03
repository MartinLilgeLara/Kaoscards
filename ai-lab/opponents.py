import random
from typing import List, Optional
from game_env import BoardCell, Card, KaosCardsEnv, resolve_captures

CORNERS = {0, 2, 6, 8}


def _evaluate_edge_safety(board: List[Optional[BoardCell]], idx: int, card: Card) -> float:
    row = idx // 3
    col = idx % 3
    safety = 0.0

    edges = [
        (row > 0 and board[idx - 3] is None, card.north),
        (row < 2 and board[idx + 3] is None, card.south),
        (col > 0 and board[idx - 1] is None, card.west),
        (col < 2 and board[idx + 1] is None, card.east),
    ]

    for is_open, val in edges:
        if not is_open:
            safety += 12.0
        elif val >= 8:
            safety += 10.0
        elif val <= 3:
            safety -= 15.0

    return safety


def _get_moves(board: List[Optional[BoardCell]], deck: List[Card], used: List[int]):
    moves = []
    for c_idx, card in enumerate(deck):
        if c_idx in used:
            continue
        for cell_idx in range(9):
            if board[cell_idx] is None:
                moves.append((c_idx, card, cell_idx))
    return moves


def _minimax(
    board: List[Optional[BoardCell]],
    my_deck: List[Card],
    my_used: List[int],
    opp_deck: List[Card],
    opp_used: List[int],
    my_side: str,
    opp_side: str,
    depth: int,
    alpha: float,
    beta: float,
    maximizing: bool,
) -> float:
    if depth == 0 or (len(my_used) + len(opp_used)) >= 9:
        my_cnt = sum(1 for c in board if c is not None and c.owner == my_side)
        opp_cnt = sum(1 for c in board if c is not None and c.owner == opp_side)
        return (my_cnt - opp_cnt) * 100.0

    if maximizing:
        max_eval = float("-inf")
        for c_idx, card, cell_idx in _get_moves(board, my_deck, my_used):
            temp_board = list(board)
            temp_board[cell_idx] = BoardCell(card, my_side)
            next_board, _ = resolve_captures(temp_board, cell_idx, card, my_side)

            ev = _minimax(
                next_board,
                my_deck,
                my_used + [c_idx],
                opp_deck,
                opp_used,
                my_side,
                opp_side,
                depth - 1,
                alpha,
                beta,
                False,
            )
            if ev > max_eval:
                max_eval = ev
            if ev > alpha:
                alpha = ev
            if beta <= alpha:
                break
        return max_eval
    else:
        min_eval = float("inf")
        for c_idx, card, cell_idx in _get_moves(board, opp_deck, opp_used):
            temp_board = list(board)
            temp_board[cell_idx] = BoardCell(card, opp_side)
            next_board, _ = resolve_captures(temp_board, cell_idx, card, opp_side)

            ev = _minimax(
                next_board,
                my_deck,
                my_used,
                opp_deck,
                opp_used + [c_idx],
                my_side,
                opp_side,
                depth - 1,
                alpha,
                beta,
                True,
            )
            if ev < min_eval:
                min_eval = ev
            if ev < beta:
                beta = ev
            if beta <= alpha:
                break
        return min_eval


def choose_bot_action(env: KaosCardsEnv, side: str, algorithm: str = "corner_defender") -> int:
    valid_actions = env.get_valid_actions(side)
    if len(valid_actions) == 1 or algorithm == "random_pure":
        return random.choice(valid_actions)

    my_deck = env.blue_deck if side == "BLUE" else env.red_deck
    my_used = env.blue_used if side == "BLUE" else env.red_used
    opp_side = "RED" if side == "BLUE" else "BLUE"
    opp_deck = env.red_deck if side == "BLUE" else env.blue_deck
    opp_used = env.red_used if side == "BLUE" else env.blue_used

    # Pré-avalia capturas imediatas e ordena (acelera poda Alpha-Beta)
    candidates = []
    for action_id in valid_actions:
        c_idx = action_id // 9
        cell_idx = action_id % 9
        card = my_deck[c_idx]
        temp_board = list(env.board)
        temp_board[cell_idx] = BoardCell(card, side)
        next_board, flipped = resolve_captures(temp_board, cell_idx, card, side)
        candidates.append((action_id, c_idx, cell_idx, card, next_board, len(flipped)))

    candidates.sort(key=lambda x: -x[5])
    empty_slots = sum(1 for c in env.board if c is None)

    best_score = float("-inf")
    best_action = candidates[0][0]

    for action_id, c_idx, cell_idx, card, next_board, flip_cnt in candidates:
        if algorithm == "greedy_flips":
            score = flip_cnt * 100.0 + random.uniform(0, 5)
        elif algorithm == "corner_defender":
            score = (
                flip_cnt * 45.0
                + (55.0 if cell_idx in CORNERS else 0.0)
                + _evaluate_edge_safety(next_board, cell_idx, card)
                + random.uniform(0, 5)
            )
        elif algorithm == "minimax_d3":
            # Mesma profundidade adaptativa do botEngine.ts
            dyn_depth = 1 if empty_slots >= 7 else (2 if empty_slots >= 5 else 3)
            score = (
                _minimax(
                    next_board,
                    my_deck,
                    my_used + [c_idx],
                    opp_deck,
                    opp_used,
                    side,
                    opp_side,
                    dyn_depth,
                    float("-inf"),
                    float("inf"),
                    False,
                )
                + flip_cnt * 15.0
                + random.uniform(0, 3)
            )
        else:
            score = random.uniform(0, 100)

        if score > best_score:
            best_score = score
            best_action = action_id

    return best_action