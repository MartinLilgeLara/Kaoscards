import { corsHeaders } from '../_shared/cors.ts';
import {
  errorResponse,
  getAdminClient,
  jsonResponse,
  requireUserByToken,
} from '../_shared/supabaseAdmin.ts';

async function applyRankedElo(
  supabase: ReturnType<typeof getAdminClient>,
  winner: 'BLUE' | 'RED',
  bluePlayerId: string,
  redPlayerId: string | null
) {
  if (!redPlayerId) return;

  const winnerId = winner === 'BLUE' ? bluePlayerId : redPlayerId;
  const loserId = winner === 'BLUE' ? redPlayerId : bluePlayerId;

  const { data: players } = await supabase
    .from('users')
    .select('id, elo_rating')
    .in('id', [winnerId, loserId]);

  const winnerRow = players?.find((p) => p.id === winnerId);
  const loserRow = players?.find((p) => p.id === loserId);

  if (winnerRow) {
    await supabase
      .from('users')
      .update({ elo_rating: (winnerRow.elo_rating ?? 1000) + 15 })
      .eq('id', winnerId);
  }

  if (loserRow) {
    await supabase
      .from('users')
      .update({ elo_rating: Math.max(0, (loserRow.elo_rating ?? 1000) - 10) })
      .eq('id', loserId);
  }
}

function buildBotDeck(allowedCardIds: string[], deckMode: string): string[] {
  if (allowedCardIds.length === 0) return [];

  if (deckMode === 'fixed' && allowedCardIds.length >= 5) {
    return allowedCardIds.slice(0, 5);
  }

  // Modo random_pool: embaralha o pool permitido; se tiver < 5 cartas únicas, completa repetindo
  const shuffled = [...allowedCardIds].sort(() => Math.random() - 0.5);
  const deck: string[] = [];

  for (let i = 0; i < 5; i++) {
    deck.push(shuffled[i % shuffled.length]);
  }

  return deck;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { action, ...params } = await req.json();
    const supabase = getAdminClient();

    // ------------------------------------------------------------------
    // 1. GET_ACTIVE_MATCH (Retoma partidas PvP e PvE em andamento)
    // ------------------------------------------------------------------
    if (action === 'get_active_match') {
      const sessionToken = String(params.session_token ?? '').trim();
      if (!sessionToken) {
        return jsonResponse({ match: null });
      }

      const { data: user } = await supabase
        .from('users')
        .select('id')
        .eq('session_token', sessionToken)
        .maybeSingle();

      if (!user) {
        return jsonResponse({ match: null });
      }

      // REMOVIDO o .eq('is_pve', false) para incluir partidas contra IA
      const { data: match } = await supabase
        .from('matches')
        .select('*')
        .eq('status', 'active')
        .or(`blue_player_id.eq.${user.id},red_player_id.eq.${user.id}`)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!match) {
        return jsonResponse({ match: null });
      }

      // Timeout de 3 min aplica-se apenas a partidas PvP
      if (!match.is_pve) {
        const elapsedSec =
          (Date.now() - new Date(match.turn_started_at).getTime()) / 1000;

        if (elapsedSec >= 180) {
          const winner: 'BLUE' | 'RED' =
            match.current_turn === 'BLUE' ? 'RED' : 'BLUE';
          const nowIso = new Date().toISOString();
          const currentLog = Array.isArray(match.turns_log) ? match.turns_log : [];

          const { data: updated } = await supabase
            .from('matches')
            .update({
              status: 'abandoned',
              winner,
              finished_at: nowIso,
              turns_log: [
                ...currentLog,
                {
                  turn: match.turn_number,
                  player: match.current_turn,
                  event: 'INACTIVITY_TIMEOUT_3M',
                  timestamp: nowIso,
                },
              ],
            })
            .eq('id', match.id)
            .eq('status', 'active')
            .select('*')
            .maybeSingle();

          if (updated && match.is_ranked) {
            await applyRankedElo(
              supabase,
              winner,
              match.blue_player_id,
              match.red_player_id
            );
          }

          return jsonResponse({ match: null });
        }
      }

      return jsonResponse({ match });
    }
    // Demais ações exigem sessão válida
    const user = await requireUserByToken(supabase, params.session_token);

    // ------------------------------------------------------------------
    // 2. CREATE_MATCH (Partida PvP ranqueada ou sala privada)
    // ------------------------------------------------------------------
    if (action === 'create_match') {
      const roomCode = String(params.room_code ?? '').trim();
      const isRanked = Boolean(params.is_ranked);
      const blueId = String(params.blue_id ?? '');
      const redId = String(params.red_id ?? '');
      const blueDeck = Array.isArray(params.blue_deck) ? params.blue_deck : [];
      const redDeck = Array.isArray(params.red_deck) ? params.red_deck : [];

      if (!roomCode || !blueId || !redId) {
        return errorResponse('Dados inválidos para criar partida.');
      }

      const twentySecondsAgo = new Date(Date.now() - 20_000).toISOString();
      const { data: existing } = await supabase
        .from('matches')
        .select('id')
        .eq('room_code', roomCode)
        .eq('status', 'active')
        .gt('created_at', twentySecondsAgo)
        .limit(1)
        .maybeSingle();

      if (existing?.id) {
        return jsonResponse({ id: existing.id });
      }

      const { data: usersData } = await supabase
        .from('users')
        .select('id, username')
        .in('id', [blueId, redId]);

      const blueName =
        usersData?.find((u) => u.id === blueId)?.username || 'Azul';
      const redName =
        usersData?.find((u) => u.id === redId)?.username || 'Vermelho';

      const { data: created, error: createError } = await supabase
        .from('matches')
        .insert({
          room_code: roomCode,
          is_ranked: isRanked,
          is_pve: false,
          blue_player_id: blueId,
          red_player_id: redId,
          blue_username: blueName,
          red_username: redName,
          blue_deck_ids: blueDeck,
          red_deck_ids: redDeck,
        })
        .select('id')
        .single();

      if (createError || !created) {
        return errorResponse(createError?.message || 'Erro ao criar partida.');
      }

      return jsonResponse({ id: created.id });
    }

    // ------------------------------------------------------------------
    // 3. CREATE_PVE_MATCH (Partida contra Bot da fila PvE dedicada)
    // ------------------------------------------------------------------
    if (action === 'create_pve_match') {
      const specificBotId = params.bot_profile_id
        ? String(params.bot_profile_id)
        : null;
      const tier = params.tier ? String(params.tier).toUpperCase() : null;
      const blueDeck = Array.isArray(params.blue_deck) ? params.blue_deck : [];

      if (blueDeck.length !== 5) {
        return errorResponse('Selecione um baralho válido de 5 cartas.');
      }

      let query = supabase
        .from('bot_profiles')
        .select('*')
        .eq('is_active', true);

      if (specificBotId) {
        query = query.eq('id', specificBotId);
      } else if (tier) {
        query = query.eq('tier', tier);
      }

      const { data: bots, error: botErr } = await query;

      if (botErr || !bots || bots.length === 0) {
        return errorResponse('Nenhum oponente de IA disponível no momento.');
      }

      const chosenBot = bots[Math.floor(Math.random() * bots.length)];

      // Garante cartas caso o pool do bot esteja vazio por algum erro de cadastro
      let cardPool: string[] = Array.isArray(chosenBot.allowed_card_ids)
        ? chosenBot.allowed_card_ids
        : [];

      if (cardPool.length === 0) {
        const { data: fallbackCards } = await supabase
          .from('cards')
          .select('id')
          .limit(10);
        cardPool = (fallbackCards ?? []).map((c) => c.id);
      }

      const botDeck = buildBotDeck(cardPool, chosenBot.deck_mode);
      const roomCode = `PVE-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

      const { data: created, error: createError } = await supabase
        .from('matches')
        .insert({
          room_code: roomCode,
          is_ranked: false,
          is_pve: true,
          blue_player_id: user.id,
          red_player_id: null,
          blue_username: user.username,
          red_username: `${chosenBot.display_name} (IA)`,
          blue_deck_ids: blueDeck,
          red_deck_ids: botDeck,
          bot_profile_id: chosenBot.id,
          bot_algorithm: chosenBot.algorithm,
        })
        .select('id')
        .single();

      if (createError || !created) {
        return errorResponse(createError?.message || 'Erro ao iniciar duelo PvE.');
      }

      return jsonResponse({
        id: created.id,
        bot_profile: chosenBot,
      });
    }

    // ------------------------------------------------------------------
    // 4. SUBMIT_TURN (Suporta turno humano e turno do Bot em PvE)
    // ------------------------------------------------------------------
    if (action === 'submit_turn') {
      const matchId = String(params.match_id ?? '');
      const cardIndex = Number(params.card_index);
      const cardId = String(params.card_id ?? '');
      const cellIndex = Number(params.cell_index);
      const newBoard = Array.isArray(params.new_board) ? params.new_board : [];
      const flippedIndices = Array.isArray(params.flipped_indices)
        ? params.flipped_indices
        : [];

      const { data: match, error: matchError } = await supabase
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .maybeSingle();

      if (matchError || !match || match.status !== 'active') {
        return errorResponse('Partida não está ativa.');
      }

      let playerSide: 'BLUE' | 'RED';

      if (match.is_pve) {
        // No PvE, o dono da partida (BLUE) também submete o movimento calculado pelo bot (RED)
        if (match.blue_player_id !== user.id) {
          return errorResponse('Você não participa desta partida.');
        }
        playerSide = match.current_turn;
      } else {
        if (match.blue_player_id === user.id) {
          playerSide = 'BLUE';
        } else if (match.red_player_id === user.id) {
          playerSide = 'RED';
        } else {
          return errorResponse('Você não participa desta partida.');
        }

        if (match.current_turn !== playerSide) {
          return errorResponse('Não é o seu turno.');
        }
      }

      const now = Date.now();
      const nowIso = new Date(now).toISOString();

      // Se for jogada do bot e o client enviou o tempo simulado de pensamento, usa ele
      const timeSpentMs =
        match.is_pve &&
        playerSide === 'RED' &&
        typeof params.simulated_think_ms === 'number'
          ? Math.max(0, Math.round(params.simulated_think_ms))
          : Math.max(0, Math.round(now - new Date(match.turn_started_at).getTime()));

      const logEntry = {
        turn: match.turn_number,
        player: playerSide,
        actor_type: match.is_pve && playerSide === 'RED' ? 'bot' : 'human',
        card_id: cardId,
        cell_index: cellIndex,
        flipped_indices: flippedIndices,
        time_spent_ms: timeSpentMs,
        timestamp: nowIso,
      };

      const blueUsed = [...(match.blue_used_indices ?? [])];
      const redUsed = [...(match.red_used_indices ?? [])];

      if (playerSide === 'BLUE') {
        blueUsed.push(cardIndex);
      } else {
        redUsed.push(cardIndex);
      }

      const currentLog = Array.isArray(match.turns_log) ? match.turns_log : [];
      const nextLog = [...currentLog, logEntry];

      // Fim de partida no 9º turno
      if (match.turn_number >= 9) {
        const blueBoard = newBoard.filter((c: any) => c?.owner === 'BLUE').length;
        const redBoard = newBoard.filter((c: any) => c?.owner === 'RED').length;

        let winner: 'BLUE' | 'RED' | 'DRAW' = 'DRAW';
        if (blueBoard > redBoard) winner = 'BLUE';
        else if (redBoard > blueBoard) winner = 'RED';

        const { data: updated, error: finishError } = await supabase
          .from('matches')
          .update({
            board_state: newBoard,
            blue_used_indices: blueUsed,
            red_used_indices: redUsed,
            turns_log: nextLog,
            status: 'finished',
            winner,
            finished_at: nowIso,
          })
          .eq('id', matchId)
          .eq('status', 'active')
          .eq('turn_number', match.turn_number)
          .select('*')
          .maybeSingle();

        if (finishError || !updated) {
          return errorResponse('Erro ao finalizar partida.');
        }

        if (match.is_ranked && !match.is_pve && winner !== 'DRAW') {
          await applyRankedElo(
            supabase,
            winner,
            match.blue_player_id,
            match.red_player_id
          );
        }

        return jsonResponse({ match: updated });
      }

      // Turno intermediário (1 a 8)
      const nextTurnSide = playerSide === 'BLUE' ? 'RED' : 'BLUE';

      const { data: updated, error: turnError } = await supabase
        .from('matches')
        .update({
          board_state: newBoard,
          blue_used_indices: blueUsed,
          red_used_indices: redUsed,
          turns_log: nextLog,
          turn_number: match.turn_number + 1,
          current_turn: nextTurnSide,
          turn_started_at: nowIso,
        })
        .eq('id', matchId)
        .eq('status', 'active')
        .eq('turn_number', match.turn_number)
        .select('*')
        .maybeSingle();

      if (turnError || !updated) {
        return errorResponse('Erro ao registrar jogada.');
      }

      return jsonResponse({ match: updated });
    }

    // ------------------------------------------------------------------
    // 5. EXPIRE_INACTIVE_MATCH (Encerra partida após 3 min de inatividade)
    // ------------------------------------------------------------------
    if (action === 'expire_inactive_match') {
      const matchId = String(params.match_id ?? '');

      const { data: match } = await supabase
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .maybeSingle();

      if (!match || match.status !== 'active') {
        return jsonResponse({ match });
      }

      const elapsedSec =
        (Date.now() - new Date(match.turn_started_at).getTime()) / 1000;

      if (elapsedSec < 179) {
        return jsonResponse({ match });
      }

      const winner: 'BLUE' | 'RED' =
        match.current_turn === 'BLUE' ? 'RED' : 'BLUE';
      const nowIso = new Date().toISOString();
      const currentLog = Array.isArray(match.turns_log) ? match.turns_log : [];

      const { data: updated } = await supabase
        .from('matches')
        .update({
          status: 'abandoned',
          winner,
          finished_at: nowIso,
          turns_log: [
            ...currentLog,
            {
              turn: match.turn_number,
              player: match.current_turn,
              event: 'INACTIVITY_TIMEOUT_3M',
              timestamp: nowIso,
            },
          ],
        })
        .eq('id', matchId)
        .eq('status', 'active')
        .select('*')
        .maybeSingle();

      if (!updated) {
        const { data: alreadyClosed } = await supabase
          .from('matches')
          .select('*')
          .eq('id', matchId)
          .single();
        return jsonResponse({ match: alreadyClosed });
      }

      if (match.is_ranked && !match.is_pve) {
        await applyRankedElo(
          supabase,
          winner,
          match.blue_player_id,
          match.red_player_id
        );
      }

      return jsonResponse({ match: updated });
    }

    return errorResponse('Ação inválida no módulo match.');
  } catch (err: any) {
    return errorResponse(err?.message || 'Erro interno no servidor.', 400);
  }

    // ------------------------------------------------------------------
    // 6. SURRENDER_MATCH (Desistência voluntária em PvE ou PvP)
    // ------------------------------------------------------------------
    if (action === 'surrender_match') {
      const matchId = String(params.match_id ?? '');

      const { data: match } = await supabase
        .from('matches')
        .select('*')
        .eq('id', matchId)
        .maybeSingle();

      if (!match || match.status !== 'active') {
        return jsonResponse({ match });
      }

      let surrenderingSide: 'BLUE' | 'RED';
      if (match.blue_player_id === user.id) {
        surrenderingSide = 'BLUE';
      } else if (match.red_player_id === user.id) {
        surrenderingSide = 'RED';
      } else {
        return errorResponse('Você não participa desta partida.');
      }

      const winner: 'BLUE' | 'RED' =
        surrenderingSide === 'BLUE' ? 'RED' : 'BLUE';
      const nowIso = new Date().toISOString();
      const currentLog = Array.isArray(match.turns_log) ? match.turns_log : [];

      const { data: updated, error: updateError } = await supabase
        .from('matches')
        .update({
          status: 'abandoned',
          winner,
          finished_at: nowIso,
          turns_log: [
            ...currentLog,
            {
              turn: match.turn_number,
              player: surrenderingSide,
              event: 'SURRENDER',
              timestamp: nowIso,
            },
          ],
        })
        .eq('id', matchId)
        .eq('status', 'active')
        .select('*')
        .maybeSingle();

      if (updateError) {
        return errorResponse('Erro ao processar rendição.');
      }

      if (updated && match.is_ranked && !match.is_pve) {
        await applyRankedElo(
          supabase,
          winner,
          match.blue_player_id,
          match.red_player_id
        );
      }

      return jsonResponse({ match: updated ?? match });
    }
});