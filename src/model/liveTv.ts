export type AlertChannel = 'DMAX España' | 'Alle Sender';

export interface ProgramAlert {
  id: string;
  keyword: string;
  channel: AlertChannel;
  enabled: boolean;
  createdAt: string;
}

export interface AlertsResponse {
  ok?: boolean;
  alerts: ProgramAlert[];
  activeKeywords: string[];
  updatedAt: string;
}

export interface DmaxEpgEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  startLocal: string;
  endLocal: string;
  startDateLocal: string;
  durationMin: number;
  description: string;
  genre: string;
  cover: string;
  isLive: boolean;
  matchedAlert: string | null;
  matchedAlertId: string | null;
}

export interface MatchedAlertNow {
  status: 'live' | 'soon';
  alertId: string | null;
  keyword: string;
  title: string;
  start: string;
  end: string;
  startLocal: string;
  endLocal: string;
}

export interface DmaxEpgResponse {
  ok: boolean;
  source: string;
  channelName?: string;
  timezone?: string;
  updatedAt: string;
  checkedAt?: string;
  current: DmaxEpgEvent | null;
  next: DmaxEpgEvent | null;
  upcoming: DmaxEpgEvent[];
  matchedAlertsNow: MatchedAlertNow[];
  fallbackUrl: string;
  error?: string;
}

export type ChannelCountry = 'ES' | 'DE' | 'CUSTOM';

export interface LiveChannel {
  id: string;
  name: string;
  country: ChannelCountry;
  category: string;
  logo: string;
  streamUrl: string;
  webUrl?: string;
  source: string;
  reachable?: boolean;
  latencyMs?: number;
}

export interface LiveScanResponse {
  ok: boolean;
  scanned: number;
  reachableCount: number;
  totalAvailable?: number;
  counts?: {
    ES: number;
    DE: number;
  };
  cached?: boolean;
  scannedAt: string;
  channels: LiveChannel[];
  error?: string;
}

export interface LiveChannelsResponse {
  ok: boolean;
  updatedAt: string;
  counts: {
    total: number;
    ES: number;
    DE: number;
  };
  channels: LiveChannel[];
  error?: string;
}

export interface DmaxYoutubeEpisode {
  id: string;
  youtubeId: string;
  series: string;
  title: string;
  channel: string;
  language: 'ES' | 'DE';
  note: string;
}

export const DMAX_YOUTUBE_EPISODES: DmaxYoutubeEpisode[] = [
  {
    id: 'dmax-yt-091-1',
    youtubeId: 'X1_VJVDdtlg',
    series: '091: Alerta Policía',
    title: 'De machetazo a choque frontal, dos intervenciones críticas en minutos',
    channel: 'DMAX España',
    language: 'ES',
    note: 'Zwei akute Einsätze der Policía Nacional innerhalb weniger Minuten.',
  },
  {
    id: 'dmax-yt-091-2',
    youtubeId: 'vxCNf_X-qMg',
    series: '091: Alerta Policía',
    title: '¿Qué esconden las bandas juveniles? Así actúa la policía en Madrid',
    channel: 'DMAX España',
    language: 'ES',
    note: 'Spezialeinsatz gegen Jugendbanden mitten in Madrid.',
  },
  {
    id: 'dmax-yt-091-3',
    youtubeId: 'd3G5Xkiq-m8',
    series: '091: Alerta Policía',
    title: 'Operativo Policial: Persecución, Detenciones y Reyertas',
    channel: 'DMAX España',
    language: 'ES',
    note: 'Verfolgungsjagd, Festnahmen und Straßenkonflikte live begleitet.',
  },
  {
    id: 'dmax-yt-carreteras-1',
    youtubeId: 'FnIQ1db-p-w',
    series: 'Control de Carreteras',
    title: 'Duplica la tasa y monta un escándalo en plena carretera',
    channel: 'DMAX España',
    language: 'ES',
    note: 'Guardia Civil de Tráfico bei einer eskalierenden Verkehrskontrolle.',
  },
  {
    id: 'dmax-yt-carreteras-2',
    youtubeId: 'BLZu5bgVELY',
    series: 'Control de Carreteras',
    title: 'Persecución a un vehículo que se da a la fuga tras un accidente',
    channel: 'DMAX España',
    language: 'ES',
    note: 'Verfolgung eines Unfallflüchtigen durch die Guardia Civil.',
  },
  {
    id: 'dmax-yt-seprona-1',
    youtubeId: 'uYUA-Nh_dUs',
    series: 'Seprona en acción',
    title: 'Pillado yendo a cazar ilegalmente durante la berrea',
    channel: 'DMAX España',
    language: 'ES',
    note: 'SEPRONA-Einheit der Guardia Civil stellt Wilderer auf frischer Tat.',
  },
  {
    id: 'dmax-yt-fronteras-1',
    youtubeId: 'vh6Nf-LjP_0',
    series: 'Control de Fronteras',
    title: 'Wie der Zoll Drogerieartikel und Drogen vereitelt | Spaniens Grenzschützer',
    channel: 'DMAX',
    language: 'DE',
    note: 'Spanische Zoll- und Grenzkontrollen auf Deutsch (Border Control).',
  },
];
