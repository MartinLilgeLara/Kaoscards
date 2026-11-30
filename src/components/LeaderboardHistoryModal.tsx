import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SupabaseCardRepository } from '../repositories/supabaseCardRepo';
import { BoardCell, CardData, LeaderboardEntry, MatchRecord } from '../types/game';
import { CardView } from './CardView';

interface LeaderboardHistoryModalProps {
  visible: boolean;
  initialTab: 'RANKING' | 'HISTORY';
  user: {
    id: string;
    username: string;
    session_token: string;
  };
  repo: SupabaseCardRepository;
  onClose: () => void;
}

interface ReplayFrame {
  step: number; // 0 = início, 1..N = após cada jogada
  board: (BoardCell | null)[];
  label: string;
  highlightCell?: number;
}

export function LeaderboardHistoryModal({
  visible,
  initialTab,
  user,
  repo,
  onClose,
}: LeaderboardHistoryModalProps) {
  const [activeTab, setActiveTab] = useState<'RANKING' | 'HISTORY'>(initialTab);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [history, setHistory] = useState<MatchRecord[]>([]);
  const [cardsMap, setCardsMap] = useState<Record<string, CardData>>({});
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [replayStep, setReplayStep] = useState<number>(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, visible]);

  useEffect(() => {
    if (!visible) return;
    let mounted = true;
    setLoading(true);
    setExpandedMatchId(null);

    async function loadData() {
      try {
        const [lb, hist] = await Promise.all([
          repo.getLeaderboard(),
          repo.getMatchHistory(user.session_token),
        ]);
        if (!mounted) return;
        setLeaderboard(lb);
        setHistory(hist);

        // Coleta todos os IDs de cartas das últimas 10 partidas para exibir nomes e artes no replay
        const allCardIds = new Set<string>();
        for (const m of hist) {
          (m.blue_deck_ids ?? []).forEach((id) => allCardIds.add(id));
          (m.red_deck_ids ?? []).forEach((id) => allCardIds.add(id));
          if (Array.isArray(m.turns_log)) {
            m.turns_log.forEach((t: any) => {
              if (t?.card_id) allCardIds.add(t.card_id);
            });
          }
        }

        if (allCardIds.size > 0) {
          const cardsList = await repo.getCardsByIds(Array.from(allCardIds));
          if (!mounted) return;
          const map: Record<string, CardData> = {};
          for (const c of cardsList) {
            map[c.id] = c;
          }
          setCardsMap(map);
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    loadData();
    return () => {
      mounted = false;
    };
  }, [visible, user.session_token, repo]);

  // Reconstrói todos os estados do tabuleiro turno a turno a partir do turns_log
  const buildReplayFrames = (m: MatchRecord): ReplayFrame[] => {
    const frames: ReplayFrame[] = [
      {
        step: 0,
        board: Array(9).fill(null),
        label: 'Início da partida (Tabuleiro vazio)',
      },
    ];

    const logs = Array.isArray(m.turns_log) ? m.turns_log : [];
    if (logs.length === 0) {
      frames.push({
        step: 1,
        board: m.board_state,
        label: 'Estado final da partida',
      });
      return frames;
    }

    let currentBoard: (BoardCell | null)[] = Array(9).fill(null);

    logs.forEach((t: any, idx: number) => {
      const sideLabel = t.player === 'BLUE' ? 'Azul' : 'Vermelho';

      if (t.event === 'INACTIVITY_TIMEOUT_3M') {
        frames.push({
          step: idx + 1,
          board: [...currentBoard],
          label: `T${t.turn}: ${sideLabel} excedeu 3 min (W.O.)`,
        });
        return;
      }

      const nextBoard = [...currentBoard];
      const cellIdx = Number(t.cell_index);
      const playedCard = cardsMap[t.card_id];
      const cardName = playedCard?.name || 'Carta';
      const owner: 'BLUE' | 'RED' = t.player === 'BLUE' ? 'BLUE' : 'RED';

      if (playedCard && cellIdx >= 0 && cellIdx < 9) {
        nextBoard[cellIdx] = { card: playedCard, owner };
      }

      const flipped: number[] = Array.isArray(t.flipped_indices)
        ? t.flipped_indices
        : [];
      for (const fIdx of flipped) {
        if (nextBoard[fIdx]) {
          nextBoard[fIdx] = { ...nextBoard[fIdx]!, owner };
        }
      }

      currentBoard = nextBoard;

      const flipSuffix =
        flipped.length > 0 ? ` (virou ${flipped.length})` : '';

      frames.push({
        step: idx + 1,
        board: nextBoard,
        highlightCell: cellIdx,
        label: `T${t.turn}: ${sideLabel} jogou ${cardName} na casa ${
          cellIdx + 1
        }${flipSuffix}`,
      });
    });

    return frames;
  };

  const handleToggleExpand = (m: MatchRecord) => {
    if (expandedMatchId === m.id) {
      setExpandedMatchId(null);
      return;
    }
    const totalSteps = Array.isArray(m.turns_log) ? m.turns_log.length : 0;
    setExpandedMatchId(m.id);
    setReplayStep(totalSteps); // Abre já mostrando o estado final, permitindo voltar turno a turno
  };

  const formatDate = (iso?: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.headerTitle}>CENTRAL COMPETITIVA</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* Tabs */}
          <View style={styles.tabsRow}>
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'RANKING' && styles.tabActive]}
              onPress={() => setActiveTab('RANKING')}
            >
              <Text
                style={[
                  styles.tabText,
                  activeTab === 'RANKING' && styles.tabTextActive,
                ]}
              >
                🏆 Ranking Elo
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'HISTORY' && styles.tabActive]}
              onPress={() => setActiveTab('HISTORY')}
            >
              <Text
                style={[
                  styles.tabText,
                  activeTab === 'HISTORY' && styles.tabTextActive,
                ]}
              >
                📜 Últimas 10
              </Text>
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color="#3b82f6" />
            </View>
          ) : activeTab === 'RANKING' ? (
            <ScrollView contentContainerStyle={styles.listContent}>
              {leaderboard.length === 0 ? (
                <Text style={styles.emptyText}>Nenhum jogador ranqueado ainda.</Text>
              ) : (
                leaderboard.map((entry, idx) => {
                  const isMe = entry.id === user.id;
                  const rankMedal =
                    idx === 0
                      ? '🥇'
                      : idx === 1
                      ? '🥈'
                      : idx === 2
                      ? '🥉'
                      : `#${idx + 1}`;
                  const winrate =
                    entry.ranked_matches > 0
                      ? Math.round((entry.ranked_wins / entry.ranked_matches) * 100)
                      : 0;

                  return (
                    <View
                      key={entry.id}
                      style={[styles.rankRow, isMe && styles.rankRowMe]}
                    >
                      <Text style={styles.rankPos}>{rankMedal}</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rankName}>
                          {entry.username} {isMe ? '(Você)' : ''}
                        </Text>
                        <Text style={styles.rankSub}>
                          {entry.ranked_wins}V / {entry.ranked_matches}J ({winrate}%)
                        </Text>
                      </View>
                      <Text style={styles.rankElo}>{entry.elo_rating} Elo</Text>
                    </View>
                  );
                })
              )}
            </ScrollView>
          ) : (
            <ScrollView contentContainerStyle={styles.listContent}>
              {history.length === 0 ? (
                <Text style={styles.emptyText}>
                  Você ainda não concluiu nenhuma partida.
                </Text>
              ) : (
                history.map((m) => {
                  const mySide = m.blue_player_id === user.id ? 'BLUE' : 'RED';
                  const oppSide = mySide === 'BLUE' ? 'RED' : 'BLUE';
                  const oppName =
                    mySide === 'BLUE' ? m.red_username : m.blue_username;

                  const myScore = m.board_state.filter(
                    (c) => c?.owner === mySide
                  ).length;
                  const oppScore = m.board_state.filter(
                    (c) => c?.owner === oppSide
                  ).length;

                  const isWin = m.winner === mySide;
                  const isDraw = m.winner === 'DRAW';
                  const isExpanded = expandedMatchId === m.id;

                  const frames = isExpanded ? buildReplayFrames(m) : [];
                  const safeStep = Math.min(
                    Math.max(0, replayStep),
                    Math.max(0, frames.length - 1)
                  );
                  const currentFrame = frames[safeStep];

                  return (
                    <View
                      key={m.id}
                      style={[
                        styles.matchCard,
                        isDraw
                          ? styles.matchDraw
                          : isWin
                          ? styles.matchWin
                          : styles.matchLoss,
                      ]}
                    >
                      <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={() => handleToggleExpand(m)}
                      >
                        <View style={styles.matchTopRow}>
                          <Text
                            style={[
                              styles.outcomeBadge,
                              isDraw
                                ? styles.drawText
                                : isWin
                                ? styles.winText
                                : styles.lossText,
                            ]}
                          >
                            {isDraw ? 'EMPATE' : isWin ? 'VITÓRIA' : 'DERROTA'}
                            {m.status === 'abandoned' ? ' (W.O.)' : ''}
                          </Text>

                          <Text style={styles.matchMode}>
                            {m.is_pve
                              ? '🤖 Arena IA'
                              : m.is_ranked
                              ? '⚔️ Ranqueada'
                              : '🤝 Casual'}{' '}
                            • {formatDate(m.finished_at)}
                          </Text>
                        </View>

                        <View style={styles.matchMainRow}>
                          <Text style={styles.matchVs}>vs {oppName}</Text>
                          <Text style={styles.matchScore}>
                            {m.status === 'abandoned'
                              ? 'W.O.'
                              : `${myScore} × ${oppScore}`}
                          </Text>
                        </View>

                        <Text style={styles.tapHint}>
                          {isExpanded
                            ? '▲ Fechar replay'
                            : '▼ Analisar jogada por jogada'}
                        </Text>
                      </TouchableOpacity>

                      {/* Replay Interativo Turno a Turno */}
                      {isExpanded && currentFrame && (
                        <View style={styles.detailsBox}>
                          {/* Controles de Navegação do Replay */}
                          <View style={styles.replayControls}>
                            <TouchableOpacity
                              style={[
                                styles.stepBtn,
                                safeStep === 0 && styles.stepBtnDisabled,
                              ]}
                              disabled={safeStep === 0}
                              onPress={() => setReplayStep(safeStep - 1)}
                            >
                              <Text style={styles.stepBtnText}>◀ Anterior</Text>
                            </TouchableOpacity>

                            <Text style={styles.stepCounter}>
                              Jogada {safeStep}/{frames.length - 1}
                            </Text>

                            <TouchableOpacity
                              style={[
                                styles.stepBtn,
                                safeStep >= frames.length - 1 &&
                                  styles.stepBtnDisabled,
                              ]}
                              disabled={safeStep >= frames.length - 1}
                              onPress={() => setReplayStep(safeStep + 1)}
                            >
                              <Text style={styles.stepBtnText}>Próxima ▶</Text>
                            </TouchableOpacity>
                          </View>

                          {/* Tabuleiro no Turno Selecionado */}
                          <View style={styles.miniBoard}>
                            {currentFrame.board.map((cell, idx) => {
                              const isHighlighted =
                                currentFrame.highlightCell === idx;
                              return (
                                <View
                                  key={idx}
                                  style={[
                                    styles.miniCell,
                                    isHighlighted && styles.miniCellHighlight,
                                  ]}
                                >
                                  {cell && (
                                    <CardView
                                      card={cell.card}
                                      owner={cell.owner}
                                      compact
                                    />
                                  )}
                                </View>
                              );
                            })}
                          </View>

                          {/* Lista Clicável de Turnos (com nome da carta + posição) */}
                          <View style={styles.turnsList}>
                            <Text style={styles.detailsTitle}>
                              Linha do Tempo (toque para saltar)
                            </Text>
                            {frames.map((frame) => {
                              const isCurrent = frame.step === safeStep;
                              return (
                                <TouchableOpacity
                                  key={frame.step}
                                  onPress={() => setReplayStep(frame.step)}
                                  style={[
                                    styles.turnRowItem,
                                    isCurrent && styles.turnRowItemActive,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.turnLogLine,
                                      isCurrent && styles.turnLogLineActive,
                                    ]}
                                  >
                                    • {frame.label}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '85%',
    backgroundColor: '#0f172a',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#334155',
    padding: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  headerTitle: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1,
  },
  closeBtn: {
    backgroundColor: '#1e293b',
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeText: {
    color: '#cbd5e1',
    fontWeight: '900',
    fontSize: 14,
  },
  tabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  tabBtn: {
    flex: 1,
    backgroundColor: '#1e293b',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
  },
  tabActive: {
    backgroundColor: '#2563eb',
    borderColor: '#60a5fa',
  },
  tabText: {
    color: '#94a3b8',
    fontWeight: '800',
    fontSize: 13,
  },
  tabTextActive: {
    color: '#ffffff',
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  listContent: {
    gap: 8,
    paddingBottom: 12,
  },
  emptyText: {
    color: '#94a3b8',
    textAlign: 'center',
    paddingVertical: 24,
    fontSize: 13,
  },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1e293b',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    gap: 10,
    borderWidth: 1,
    borderColor: '#334155',
  },
  rankRowMe: {
    borderColor: '#facc15',
    backgroundColor: '#1e293b',
  },
  rankPos: {
    color: '#facc15',
    fontSize: 16,
    fontWeight: '900',
    width: 34,
    textAlign: 'center',
  },
  rankName: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '800',
  },
  rankSub: {
    color: '#94a3b8',
    fontSize: 11,
    marginTop: 1,
  },
  rankElo: {
    color: '#facc15',
    fontSize: 14,
    fontWeight: '900',
  },
  matchCard: {
    backgroundColor: '#1e293b',
    padding: 12,
    borderRadius: 12,
    borderLeftWidth: 4,
    gap: 4,
  },
  matchWin: {
    borderLeftColor: '#22c55e',
  },
  matchLoss: {
    borderLeftColor: '#ef4444',
  },
  matchDraw: {
    borderLeftColor: '#94a3b8',
  },
  matchTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  outcomeBadge: {
    fontSize: 11,
    fontWeight: '900',
  },
  winText: {
    color: '#4ade80',
  },
  lossText: {
    color: '#f87171',
  },
  drawText: {
    color: '#cbd5e1',
  },
  matchMode: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '600',
  },
  matchMainRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  matchVs: {
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: '800',
  },
  matchScore: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '900',
  },
  tapHint: {
    color: '#60a5fa',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
  },
  detailsBox: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#334155',
    gap: 10,
  },
  replayControls: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    padding: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#334155',
  },
  stepBtn: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  stepBtnDisabled: {
    backgroundColor: '#1e293b',
    opacity: 0.45,
  },
  stepBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '800',
  },
  stepCounter: {
    color: '#facc15',
    fontSize: 12,
    fontWeight: '900',
  },
  detailsTitle: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  miniBoard: {
    width: 222,
    height: 222,
    alignSelf: 'center',
    backgroundColor: '#0f172a',
    padding: 4,
    borderRadius: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignContent: 'space-between',
  },
  miniCell: {
    width: '31.5%',
    height: '31.5%',
    backgroundColor: '#1e293b',
    borderRadius: 6,
    padding: 1,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  miniCellHighlight: {
    borderColor: '#facc15',
  },
  turnsList: {
    gap: 4,
  },
  turnRowItem: {
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
  },
  turnRowItemActive: {
    backgroundColor: '#1e3a8a',
    borderLeftWidth: 3,
    borderLeftColor: '#facc15',
  },
  turnLogLine: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '600',
  },
  turnLogLineActive: {
    color: '#ffffff',
    fontWeight: '800',
  },
});