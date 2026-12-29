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

export type ChannelCountry = 'ES' | 'DE' | 'ADULT' | 'CUSTOM';

export interface LiveChannel {
  id: string;
  name: string;
  country: ChannelCountry;
  category: string;
  description?: string;
  logo: string;
  streamUrl: string;
  webUrl?: string;
  source: string;
  reachable?: boolean;
  latencyMs?: number;
  adultGroup?: string;
  /** v26: Layout eingebrannter Werbung (siehe lib/adCover.ts) */
  adLayout?: string;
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

export interface LiveChannelEpgNow {
  title: string;
  start: string;
  stop: string;
  remainingMin: number;
  progressPct: number;
  timeLabel: string;
}

export interface LiveChannelEpgNext {
  title: string;
  start: string;
  timeLabel: string;
}

export interface LiveChannelEpgEntry {
  now: LiveChannelEpgNow;
  next: LiveChannelEpgNext | null;
}

export interface LiveTvEpgResponse {
  ok: boolean;
  updatedAt: string;
  count?: number;
  epg: Record<string, LiveChannelEpgEntry>;
  error?: string;
}

export interface LiveChannelsResponse {
  ok: boolean;
  updatedAt: string;
  counts: {
    total: number;
    ES: number;
    DE: number;
    ADULT?: number;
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
  duration?: string;
  note: string;
}

export { DMAX_YOUTUBE_EPISODES } from '../data/dmaxVideos';

export interface TonightProgramItem {
  id: string;
  channelId: string;
  channelName: string;
  channelLogo: string;
  category: string;
  country: string;
  playable: boolean;
  externalUrl: string;
  title: string;
  cleanTitle: string;
  start: string;
  stop: string;
  timeLabel: string;
  startLocal: string;
  isLive: boolean;
  durationMin: number;
  remainingMin: number;
  progressPct: number;
}

export interface TonightEpgResponse {
  ok: boolean;
  updatedAt: string;
  hours: number;
  count: number;
  items: TonightProgramItem[];
  error?: string;
}

export interface RadioStation {
  id: string;
  name: string;
  category: string;
  description: string;
  learningTip: string;
  streamUrl: string;
  format: 'm3u8' | 'aac' | 'mp3' | string;
  logo: string;
}

export interface RadioStationsResponse {
  ok: boolean;
  updatedAt: string;
  count: number;
  stations: RadioStation[];
  error?: string;
}

export type AdultRating = 'up' | 'down';

export interface EpornerCategory {
  id: string;
  label: string;
  query: string;
  order: string;
  gay?: number;
  group?: string;
}

export type AdultQuickFilter = 'all' | 'cuckold' | 'bdsm' | 'hardcore' | 'gay';

export interface EpornerVideo {
  id: string;
  title: string;
  lengthSec: number;
  lengthMin: string;
  views: number;
  rate: string;
  added: string;
  thumb: string;
  thumbs: string[];
  embedUrl: string;
  url: string;
  keywords: string;
}
