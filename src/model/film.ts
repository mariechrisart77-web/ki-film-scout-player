export type FeedbackRating =
  | '🔥 Wie Planet 9'
  | '👍 Gefällt mir'
  | '👎 Nicht mein Fall';

export const FEEDBACK_RATINGS: FeedbackRating[] = [
  '🔥 Wie Planet 9',
  '👍 Gefällt mir',
  '👎 Nicht mein Fall',
];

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
