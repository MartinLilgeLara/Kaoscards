export interface PatchNoteEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export const PATCH_NOTES: PatchNoteEntry[] = [
  {
    version: 'v1.2.0',
    date: '30/11/2026',
    title: 'Arena IA & Telemetria de Duelos',
    highlights: [
      'Nova fila dedicada Arena IA: enfrente oponentes controlados por inteligência artificial escolhidos na sorte.',
      'Diferentes personalidades e estilos de jogo de bots (do instinto caótico ao cálculo antecipado).',
      'Partidas contra IA agora aparecem no Histórico com replay turno a turno.',
      'Adicionada central de Patch Notes no Lobby para acompanhar as novidades do jogo.',
    ],
  },
  {
    version: 'v1.1.0',
    date: '20/11/2026',
    title: 'Central Competitiva & Baralhos',
    highlights: [
      'Ranking Elo global com top 20 jogadores e taxa de vitória.',
      'Histórico das últimas 10 partidas com visualização do tabuleiro final.',
      'Suporte a até 5 baralhos salvos e modo Duelo Local no mesmo aparelho.',
    ],
  },
];