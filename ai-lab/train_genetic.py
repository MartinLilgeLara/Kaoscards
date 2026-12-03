from concurrent.futures import ProcessPoolExecutor
import json
import os
import random
import time
import urllib.request
import numpy as np
from game_env import Card, DEFAULT_CARD_POOL, KaosCardsEnv
from opponents import choose_bot_action

SUPABASE_URL = "https://auzducmbonumgyvevlqi.supabase.co"
SUPABASE_ANON_KEY = "sb_publishable_SauTqcTiKr7-J34kRubiXw_2dT-uzUf"

# Hiperparâmetros do Experimento
POPULATION_SIZE = 1000
GENERATIONS = 60
ELITE_COUNT = 80
PARENT_POOL_SIZE = 200
MUTATION_RATE = 0.08
MUTATION_STRENGTH = 0.25
DECK_MUTATION_RATE = 0.20
GAMES_PER_EVAL = 6  # 3 como BLUE (1º turno) + 3 como RED (2º turno)

# Arquitetura da Rede Neural: 80 -> 64 -> 48 -> 45
INPUT_SIZE = 80
HIDDEN1_SIZE = 64
HIDDEN2_SIZE = 48
OUTPUT_SIZE = 45

REPORT_FILE = "checkpoints/evolution_report.json"


def fetch_supabase_cards() -> list[Card]:
    url = f"{SUPABASE_URL}/rest/v1/cards?select=id,name,north,east,south,west"
    req = urllib.request.Request(
        url,
        headers={
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": f"Bearer {SUPABASE_ANON_KEY}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
            cards = [
                Card(
                    id=str(r["id"]),
                    name=str(r["name"]),
                    north=int(r["north"]),
                    east=int(r["east"]),
                    south=int(r["south"]),
                    west=int(r["west"]),
                )
                for r in rows
            ]
            if len(cards) >= 5:
                print(f"[DB] {len(cards)} cartas reais carregadas do Supabase!")
                return cards
    except Exception as e:
        print(f"[DB] Offline ou erro ({e}). Usando DEFAULT_CARD_POOL.")
    return DEFAULT_CARD_POOL


class NeuralAgent:
    def __init__(self, card_pool_size: int, weights=None, deck_indices: list[int] = None):
        self.card_pool_size = card_pool_size
        if deck_indices is not None:
            self.deck_indices = list(deck_indices)
        else:
            self.deck_indices = random.sample(range(card_pool_size), 5)

        if weights is not None:
            self.w1, self.b1, self.w2, self.b2, self.w3, self.b3 = weights
        else:
            self.w1 = np.random.randn(INPUT_SIZE, HIDDEN1_SIZE).astype(np.float32) * np.sqrt(2.0 / INPUT_SIZE)
            self.b1 = np.zeros(HIDDEN1_SIZE, dtype=np.float32)
            self.w2 = np.random.randn(HIDDEN1_SIZE, HIDDEN2_SIZE).astype(np.float32) * np.sqrt(2.0 / HIDDEN1_SIZE)
            self.b2 = np.zeros(HIDDEN2_SIZE, dtype=np.float32)
            self.w3 = np.random.randn(HIDDEN2_SIZE, OUTPUT_SIZE).astype(np.float32) * np.sqrt(2.0 / HIDDEN2_SIZE)
            self.b3 = np.zeros(OUTPUT_SIZE, dtype=np.float32)

    def act(self, obs: list, valid_actions: list) -> int:
        x = np.asarray(obs, dtype=np.float32)
        h1 = np.maximum(0.0, x @ self.w1 + self.b1)
        h2 = np.maximum(0.0, h1 @ self.w2 + self.b2)
        logits = h2 @ self.w3 + self.b3

        valid_logits = logits[valid_actions]
        best_idx = int(np.argmax(valid_logits))
        return valid_actions[best_idx]

    def clone_and_mutate(self, partner: "NeuralAgent" = None) -> "NeuralAgent":
        child_weights = []
        parent_a = [self.w1, self.b1, self.w2, self.b2, self.w3, self.b3]
        parent_b = [partner.w1, partner.b1, partner.w2, partner.b2, partner.w3, partner.b3] if partner else parent_a

        for wa, wb in zip(parent_a, parent_b):
            mask = np.random.rand(*wa.shape) < 0.5
            child_w = np.where(mask, wa, wb).copy()
            mut_mask = np.random.rand(*child_w.shape) < MUTATION_RATE
            child_w += mut_mask * np.random.randn(*child_w.shape).astype(np.float32) * MUTATION_STRENGTH
            child_weights.append(child_w)

        combined_pool = list(dict.fromkeys(self.deck_indices + (partner.deck_indices if partner else [])))
        random.shuffle(combined_pool)
        child_deck = combined_pool[:5]
        while len(child_deck) < 5:
            cand = random.randrange(self.card_pool_size)
            if cand not in child_deck:
                child_deck.append(cand)

        if self.card_pool_size > 5 and random.random() < DECK_MUTATION_RATE:
            available = [i for i in range(self.card_pool_size) if i not in child_deck]
            if available:
                replace_pos = random.randrange(5)
                child_deck[replace_pos] = random.choice(available)

        return NeuralAgent(self.card_pool_size, child_weights, child_deck)

    def export_weights(self) -> dict:
        return {
            "architecture": [INPUT_SIZE, HIDDEN1_SIZE, HIDDEN2_SIZE, OUTPUT_SIZE],
            "w1": np.round(self.w1, 5).tolist(),
            "b1": np.round(self.b1, 5).tolist(),
            "w2": np.round(self.w2, 5).tolist(),
            "b2": np.round(self.b2, 5).tolist(),
            "w3": np.round(self.w3, 5).tolist(),
            "b3": np.round(self.b3, 5).tolist(),
        }


def setup_match_with_agent_deck(
    env: KaosCardsEnv,
    card_pool: list[Card],
    agent_deck_indices: list[int],
    agent_side: str,
):
    """BLUE sempre começa o turno 1 (regra oficial do servidor)."""
    env.reset(starting_player="BLUE")
    chosen_cards = [card_pool[i] for i in agent_deck_indices]
    random.shuffle(chosen_cards)
    opp_cards = random.sample(card_pool, 5)

    if agent_side == "BLUE":
        env.blue_deck = chosen_cards
        env.red_deck = opp_cards
    else:
        env.blue_deck = opp_cards
        env.red_deck = chosen_cards


def play_match_with_trace(
    env: KaosCardsEnv,
    card_pool: list[Card],
    agent: NeuralAgent,
    agent_side: str,
    opponent_algo: str,
) -> tuple[float, bool, list[tuple[str, int, int]]]:
    setup_match_with_agent_deck(env, card_pool, agent.deck_indices, agent_side)
    moves_trace: list[tuple[str, int, int]] = []

    while not env.done:
        turn_side = env.current_turn
        turn_num = env.turn_number
        if turn_side == agent_side:
            action = agent.act(env.get_observation(agent_side), env.get_valid_actions(agent_side))
            card_idx = action // 9
            cell_idx = action % 9
            deck = env.blue_deck if agent_side == "BLUE" else env.red_deck
            moves_trace.append((deck[card_idx].id, cell_idx, turn_num))
        else:
            action = choose_bot_action(env, turn_side, opponent_algo)
        env.step(action)

    blue_score, red_score = env.get_scores()
    my_score = blue_score if agent_side == "BLUE" else red_score
    opp_score = red_score if agent_side == "BLUE" else blue_score
    winner = env.get_winner()

    if winner == agent_side:
        fit = 100.0 + (my_score - opp_score) * 8.0
    elif winner == "DRAW":
        fit = 20.0
    else:
        fit = -40.0 + (my_score - opp_score) * 8.0

    return fit, (winner == agent_side), moves_trace


def _pick_sparring_for_game(phase: str, game_idx: int) -> str:
    """Liga Mista com Oráculo, Bastião e Valéria (sem viés de um único bot)."""
    if phase == "phase1_chaos":
        return "random_pure"
    if phase == "phase2_greedy":
        return "greedy_flips" if game_idx % 3 != 0 else "random_pure"
    # Fase 3: 3 partidas vs Oráculo (minimax_d3), 2 vs Bastião (corner_defender), 1 vs Valéria (greedy_flips)
    schedule = [
        "minimax_d3",
        "minimax_d3",
        "minimax_d3",
        "corner_defender",
        "corner_defender",
        "greedy_flips",
    ]
    return schedule[game_idx % len(schedule)]


def _evaluate_chunk(args):
    agents_chunk, card_pool, phase = args
    env = KaosCardsEnv(card_pool=card_pool)

    scores = []
    chunk_card_stats: dict[str, dict] = {}
    chunk_board_heatmap = [0] * 9
    chunk_turn_cell_heatmap = [[0] * 9 for _ in range(9)]

    for agent in agents_chunk:
        total_fit = 0.0
        for g in range(GAMES_PER_EVAL):
            side = "BLUE" if g % 2 == 0 else "RED"
            algo = _pick_sparring_for_game(phase, g)
            fit, won, trace = play_match_with_trace(env, card_pool, agent, side, algo)
            total_fit += fit

            for card_id, cell_idx, turn_num in trace:
                t_idx = turn_num - 1
                chunk_board_heatmap[cell_idx] += 1
                chunk_turn_cell_heatmap[t_idx][cell_idx] += 1

                if card_id not in chunk_card_stats:
                    chunk_card_stats[card_id] = {
                        "plays": 0,
                        "wins": 0,
                        "heatmap": [0] * 9,
                        "turn_counts": [0] * 9,
                    }
                st = chunk_card_stats[card_id]
                st["plays"] += 1
                if won:
                    st["wins"] += 1
                st["heatmap"][cell_idx] += 1
                st["turn_counts"][t_idx] += 1

        scores.append(total_fit / GAMES_PER_EVAL)

    return scores, chunk_card_stats, chunk_board_heatmap, chunk_turn_cell_heatmap


def audit_champion(
    card_pool: list[Card],
    agent: NeuralAgent,
    matches_per_opp: int = 80,
) -> dict:
    """Auditoria completa contra todos os 4 perfis (incluindo Oráculo minimax_d3)."""
    env = KaosCardsEnv(card_pool=card_pool)
    opponents = ["random_pure", "greedy_flips", "corner_defender", "minimax_d3"]

    side_stats = {
        "BLUE": {"games": 0, "wins": 0, "draws": 0},
        "RED": {"games": 0, "wins": 0, "draws": 0},
    }
    by_opponent = {op: {"games": 0, "wins": 0, "draws": 0} for op in opponents}
    sample_sequences = {"BLUE": [], "RED": []}

    for op in opponents:
        for i in range(matches_per_opp):
            side = "BLUE" if i % 2 == 0 else "RED"
            _, won, trace = play_match_with_trace(env, card_pool, agent, side, op)
            winner = env.get_winner()
            draw = winner == "DRAW"

            side_stats[side]["games"] += 1
            by_opponent[op]["games"] += 1
            if won:
                side_stats[side]["wins"] += 1
                by_opponent[op]["wins"] += 1
            elif draw:
                side_stats[side]["draws"] += 1
                by_opponent[op]["draws"] += 1

            if op == "minimax_d3" and won and len(sample_sequences[side]) == 0:
                card_map = {c.id: c.name for c in card_pool}
                sample_sequences[side] = [
                    f"T{t}: {card_map.get(cid, cid)} -> Casa {cell + 1}"
                    for cid, cell, t in trace
                ]

    def pct(w: int, g: int) -> float:
        return round((w / g) * 100.0, 1) if g > 0 else 0.0

    return {
        "win_rate_blue_1st": pct(side_stats["BLUE"]["wins"], side_stats["BLUE"]["games"]),
        "win_rate_red_2nd": pct(side_stats["RED"]["wins"], side_stats["RED"]["games"]),
        "by_opponent": {
            op: pct(st["wins"], st["games"]) for op, st in by_opponent.items()
        },
        "winning_play_order_examples": sample_sequences,
    }


def main():
    os.makedirs("checkpoints", exist_ok=True)
    card_pool = fetch_supabase_cards()
    cards_catalog = {
        c.id: {
            "id": c.id,
            "name": c.name,
            "north": c.north,
            "east": c.east,
            "south": c.south,
            "west": c.west,
        }
        for c in card_pool
    }

    population = [NeuralAgent(len(card_pool)) for _ in range(POPULATION_SIZE)]
    generations_timeline = []
    num_workers = max(1, os.cpu_count() or 1)
    best_ever_agent = population[0]
    best_ever_score = float("-inf")

    print(
        f"Evoluindo {GENERATIONS} gerações "
        f"({POPULATION_SIZE} agentes em {num_workers} núcleos)...\n"
    )
    start_time = time.time()

    with ProcessPoolExecutor(max_workers=num_workers) as executor:
        for gen in range(1, GENERATIONS + 1):
            if gen <= 15:
                phase = "phase1_chaos"
            elif gen <= 35:
                phase = "phase2_greedy"
            else:
                phase = "phase3_mixed_league"

            chunk_size = max(1, POPULATION_SIZE // num_workers)
            chunks = [
                (population[i : i + chunk_size], card_pool, phase)
                for i in range(0, POPULATION_SIZE, chunk_size)
            ]

            fitness_list = []
            gen_board_heatmap = [0] * 9
            gen_turn_cell_heatmap = [[0] * 9 for _ in range(9)]
            gen_cards_stats: dict[str, dict] = {}

            for scores, chunk_cstats, chunk_bmap, chunk_tmap in executor.map(_evaluate_chunk, chunks):
                fitness_list.extend(scores)
                for idx in range(9):
                    gen_board_heatmap[idx] += chunk_bmap[idx]
                    for t in range(9):
                        gen_turn_cell_heatmap[t][idx] += chunk_tmap[t][idx]

                for cid, st in chunk_cstats.items():
                    if cid not in gen_cards_stats:
                        gen_cards_stats[cid] = {
                            "plays": 0,
                            "wins": 0,
                            "heatmap": [0] * 9,
                            "turn_counts": [0] * 9,
                        }
                    dst = gen_cards_stats[cid]
                    dst["plays"] += st["plays"]
                    dst["wins"] += st["wins"]
                    for i in range(9):
                        dst["heatmap"][i] += st["heatmap"][i]
                        dst["turn_counts"][i] += st["turn_counts"][i]

            fitness_scores = np.asarray(fitness_list, dtype=np.float32)
            ranked_indices = np.argsort(fitness_scores)[::-1]
            gen_champion = population[ranked_indices[0]]
            best_fit = float(fitness_scores[ranked_indices[0]])
            avg_fit = float(np.mean(fitness_scores))

            if phase == "phase3_mixed_league" and best_fit > best_ever_score:
                best_ever_score = best_fit
                best_ever_agent = gen_champion

            elite_adoption = {c.id: 0 for c in card_pool}
            for idx in ranked_indices[:ELITE_COUNT]:
                for c_idx in population[idx].deck_indices:
                    elite_adoption[card_pool[c_idx].id] += 1

            champ_audit = None
            if gen == 1 or gen % 5 == 0 or gen == GENERATIONS:
                champ_audit = audit_champion(card_pool, gen_champion, matches_per_opp=80)
                elapsed = time.time() - start_time
                top_cards = sorted(elite_adoption.items(), key=lambda x: -x[1])[:3]
                meta_str = ", ".join(f"{cards_catalog[cid]['name']}({cnt})" for cid, cnt in top_cards)
                print(
                    f"Gen {gen:02d}/{GENERATIONS} [{elapsed:5.1f}s] | {phase:<19} | "
                    f"BLUE: {champ_audit['win_rate_blue_1st']:4.1f}% | RED: {champ_audit['win_rate_red_2nd']:4.1f}% | "
                    f"Oráculo: {champ_audit['by_opponent']['minimax_d3']:4.1f}% | Meta: {meta_str}"
                )

            generations_timeline.append({
                "generation": gen,
                "sparring": phase,
                "best_fitness": round(best_fit, 2),
                "avg_fitness": round(avg_fit, 2),
                "champion_deck_ids": [card_pool[i].id for i in gen_champion.deck_indices],
                "elite_deck_adoption": elite_adoption,
                "population_board_heatmap": gen_board_heatmap,
                "population_turn_cell_heatmap": gen_turn_cell_heatmap,
                "population_cards_stats": gen_cards_stats,
                "champion_audit": champ_audit,
            })

            next_population = [population[i] for i in ranked_indices[:ELITE_COUNT]]
            parents = [population[i] for i in ranked_indices[:PARENT_POOL_SIZE]]

            while len(next_population) < POPULATION_SIZE:
                p1 = parents[np.random.randint(0, PARENT_POOL_SIZE)]
                p2 = parents[np.random.randint(0, PARENT_POOL_SIZE)]
                next_population.append(p1.clone_and_mutate(p2))

            population = next_population

    final_champion = best_ever_agent or population[0]
    final_deck_cards = [card_pool[i] for i in final_champion.deck_indices]

    full_report = {
        "cards_catalog": cards_catalog,
        "generations_timeline": generations_timeline,
    }

    with open(REPORT_FILE, "w", encoding="utf-8") as f:
        json.dump(full_report, f, indent=2, ensure_ascii=False)

    bundle = {
        "bot_profile_payload": {
            "persona_slug": "kaos_neural_v1",
            "display_name": "Nexus Evoluído",
            "tier": "HARD",
            "algorithm": "neural_evo",
            "allowed_card_ids": [c.id for c in final_deck_cards],
            "deck_mode": "fixed",
            "mistake_chance": 0.05,
            "think_time_min_ms": 900,
            "think_time_max_ms": 1800,
            "notes": f"Treinado por {GENERATIONS} gerações (Liga Mista com Oráculo).",
        },
        "neural_weights": final_champion.export_weights(),
    }

    bundle_path = f"checkpoints/neural_bot_gen{GENERATIONS:02d}_bundle.json"
    with open(bundle_path, "w", encoding="utf-8") as f:
        json.dump(bundle, f, indent=2, ensure_ascii=False)

    print("\n================ TREINO CONCLUÍDO ================")
    print(f"Dados salvos em:   {REPORT_FILE}")
    print(f"Bundle do campeão: {bundle_path}")


if __name__ == "__main__":
    main()