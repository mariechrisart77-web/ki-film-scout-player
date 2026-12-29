export type FeedbackRating =
  | '🔥 Wie Planet 9'
  | '👍 Gefällt mir'
  | '👎 Nicht mein Fall';

export const FEEDBACK_RATINGS: FeedbackRating[] = [
  '🔥 Wie Planet 9',
  '👍 Gefällt mir',
  '👎 Nicht mein Fall',
];

export type PinScope = 'off' | 'adult' | 'all';

export type SortOption =
  | 'recommended'
  | 'longest'
  | 'shortest'
  | 'rating'
  | 'newest';

export interface Film {
  id: string;
  title: string;
  creator: string;
  year: number;
  url: string;
  platform: 'youtube' | 'vimeo' | string;
  videoId: string;
  duration: string;
  genre: string;
  language: string;
  audioTracks: string[];
  views: string;
  episodes: string;
  embeddable: boolean;
  thumbnail: string;
  summary: string;
  /** Optional explicit series name for grouping episodes/parts. */
  series?: string;
  /** Optional ISO date when added to catalog. */
  addedAt?: string;
  /** 18+-Inhalt: wird nur angezeigt, wenn der 18+-Schalter aktiv ist. */
  adult?: boolean;
  /** Direkte Embed-URL für Nicht-YouTube-Plattformen (nur genutzt, wenn embeddable === true). */
  embedUrl?: string;
}

const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  vimeo: 'Vimeo',
  eporner: 'Eporner',
  xvideos: 'Xvideos',
  pornhub: 'Pornhub',
  xhamster: 'xHamster',
  spankbang: 'SpankBang',
};

export function platformName(platform: string): string {
  return PLATFORM_NAMES[platform] ?? (platform ? platform.charAt(0).toUpperCase() + platform.slice(1) : 'der Plattform');
}

export interface FeedbackEntry {
  id?: string;
  filmId: string;
  title: string;
  url: string;
  rating: FeedbackRating;
  note: string;
  genre: string;
  language: string;
  date: string;
  createdAt: string;
  notionSynced?: boolean;
}

export interface CustomSource {
  id: string;
  name: string;
  url: string;
  note?: string;
}

export interface PlaybackProgressEntry {
  positionSec: number;
  durationSec: number;
  updatedAt: string;
}

export interface UserStateResponse {
  watchedIds: string[];
  watchlistIds: string[];
  skippedIds?: string[];
  sources?: CustomSource[];
  favoriteChannels?: string[];
  playbackProgress?: Record<string, PlaybackProgressEntry>;
  pinConfigured: boolean;
  pinScope: PinScope;
  updatedAt: string;
  adultRatings?: Record<string, 'up' | 'down'>;
}
