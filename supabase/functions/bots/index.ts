import { corsHeaders } from '../_shared/cors.ts';
import {
  errorResponse,
  getAdminClient,
  jsonResponse,
  requireUserByToken,
} from '../_shared/supabaseAdmin.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { action, ...params } = await req.json();
    const supabase = getAdminClient();

    // ------------------------------------------------------------------
    // 1. GET_BOT_PROFILE (Público/Autenticado: carrega config do bot na partida)
    // ------------------------------------------------------------------
    if (action === 'get_bot_profile') {
      const botId = String(params.bot_profile_id ?? '').trim();
      if (!botId) {
        return errorResponse('ID do perfil do bot não informado.');
      }

      const { data: bot, error } = await supabase
        .from('bot_profiles')
        .select('*')
        .eq('id', botId)
        .maybeSingle();

      if (error || !bot) {
        return errorResponse('Perfil de bot não encontrado.');
      }

      return jsonResponse({ bot });
    }

    // Demais ações exigem usuário autenticado com role 'mentor_admin'
    const user = await requireUserByToken(supabase, params.session_token);
    if (user.role !== 'mentor_admin') {
      return errorResponse('Acesso restrito a administradores.', 403);
    }

    // ------------------------------------------------------------------
    // 2. GET_BOTS_ANALYTICS (Lista todas as versões + Win-Rate real em PvE)
    // ------------------------------------------------------------------
    if (action === 'get_bots_analytics') {
      const [{ data: profiles, error: profErr }, { data: pveMatches, error: matchErr }] =
        await Promise.all([
          supabase
            .from('bot_profiles')
            .select('*')
            .order('persona_slug', { ascending: true })
            .order('version', { ascending: false }),
          supabase
            .from('matches')
            .select('bot_profile_id, winner, status')
            .eq('is_pve', true)
            .in('status', ['finished', 'abandoned']),
        ]);

      if (profErr || matchErr) {
        return errorResponse('Erro ao carregar estatísticas dos bots.');
      }

      // Agrupa partidas por bot_profile_id (lembrando que o Bot sempre joga como RED)
      const statsMap = new Map<
        string,
        { matches: number; botWins: number; humanWins: number; draws: number }
      >();

      for (const m of pveMatches ?? []) {
        if (!m.bot_profile_id) continue;
        const cur = statsMap.get(m.bot_profile_id) ?? {
          matches: 0,
          botWins: 0,
          humanWins: 0,
          draws: 0,
        };

        cur.matches += 1;
        if (m.winner === 'RED') cur.botWins += 1;
        else if (m.winner === 'BLUE') cur.humanWins += 1;
        else cur.draws += 1;

        statsMap.set(m.bot_profile_id, cur);
      }

      const analytics = (profiles ?? []).map((p) => {
        const st = statsMap.get(p.id) ?? {
          matches: 0,
          botWins: 0,
          humanWins: 0,
          draws: 0,
        };
        const winRate =
          st.matches > 0 ? Math.round((st.botWins / st.matches) * 1000) / 10 : 0;

        return {
          ...p,
          stats: {
            ...st,
            bot_win_rate: winRate, // Ex: 54.5 (%)
          },
        };
      });

      return jsonResponse({ bots: analytics });
    }

    // ------------------------------------------------------------------
    // 3. PUBLISH_BOT_VERSION (Cria nova versão v+1 imutável e desativa anteriores)
    // ------------------------------------------------------------------
    if (action === 'publish_bot_version') {
      const personaSlug = String(params.persona_slug ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_');
      const displayName = String(params.display_name ?? '').trim();
      const tier = String(params.tier ?? 'MEDIUM').toUpperCase();
      const algorithm = String(params.algorithm ?? 'greedy_flips').trim();
      const allowedCardIds: string[] = Array.isArray(params.allowed_card_ids)
        ? params.allowed_card_ids
        : [];
      const deckMode = params.deck_mode === 'fixed' ? 'fixed' : 'random_pool';
      const mistakeChance = Math.min(
        1,
        Math.max(0, Number(params.mistake_chance ?? 0.15))
      );
      const thinkTimeMinMs = Math.max(200, Number(params.think_time_min_ms ?? 800));
      const thinkTimeMaxMs = Math.max(
        thinkTimeMinMs,
        Number(params.think_time_max_ms ?? 1800)
      );
      const notes = params.notes ? String(params.notes).trim() : null;

      if (!personaSlug || !displayName) {
        return errorResponse('Slug da persona e nome de exibição são obrigatórios.');
      }

      if (deckMode === 'fixed' && allowedCardIds.length !== 5) {
        return errorResponse(
          'No modo baralho fixo, selecione exatamente 5 cartas.'
        );
      }

      if (deckMode === 'random_pool' && allowedCardIds.length === 0) {
        return errorResponse(
          'Selecione pelo menos 1 carta permitida para o pool do bot.'
        );
      }

      // Descobre a maior versão existente desta persona
      const { data: existingVersions } = await supabase
        .from('bot_profiles')
        .select('version')
        .eq('persona_slug', personaSlug)
        .order('version', { ascending: false })
        .limit(1);

      const nextVersion = (existingVersions?.[0]?.version ?? 0) + 1;

      // Desativa versões anteriores da mesma persona
      await supabase
        .from('bot_profiles')
        .update({ is_active: false })
        .eq('persona_slug', personaSlug);

      // Insere a nova versão como ativa
      const { data: created, error: insertError } = await supabase
        .from('bot_profiles')
        .insert({
          persona_slug: personaSlug,
          version: nextVersion,
          display_name: displayName,
          tier,
          algorithm,
          allowed_card_ids: allowedCardIds,
          deck_mode: deckMode,
          mistake_chance: mistakeChance,
          think_time_min_ms: thinkTimeMinMs,
          think_time_max_ms: thinkTimeMaxMs,
          is_active: true,
          notes,
        })
        .select('*')
        .single();

      if (insertError || !created) {
        return errorResponse(
          insertError?.message || 'Erro ao publicar nova versão do bot.'
        );
      }

      return jsonResponse({ bot: created });
    }

    // ------------------------------------------------------------------
    // 4. TOGGLE_BOT_ACTIVE (Ativar ou pausar um bot da fila PvE sem criar versão)
    // ------------------------------------------------------------------
    if (action === 'toggle_bot_active') {
      const botId = String(params.bot_profile_id ?? '').trim();
      const isActive = Boolean(params.is_active);

      const { data: updated, error } = await supabase
        .from('bot_profiles')
        .update({ is_active: isActive })
        .eq('id', botId)
        .select('*')
        .single();

      if (error || !updated) {
        return errorResponse('Erro ao atualizar status do bot.');
      }

      return jsonResponse({ bot: updated });
    }

    return errorResponse('Ação inválida no módulo bots.');
  } catch (err: any) {
    return errorResponse(err?.message || 'Erro interno no servidor.', 400);
  }
});