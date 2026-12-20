import type { FeedbackEntry, Film } from '../model/film';

/**
 * Parses duration strings like "1:43:16", "46:23", "10:51", "3:11" into total seconds.
 */
export function parseDurationToSeconds(duration: string | undefined): number {
  if (!duration || typeof duration !== 'string') return 0;
  const cleaned = duration.trim().replace(/[^\d:]/g, '');
  if (!cleaned) return 0;
  const parts = cleaned.split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return 0;
}

export function ratingRank(entry: FeedbackEntry | undefined): number {
  if (!entry) return 0;
  if (entry.rating.startsWith('🔥')) return 3;
  if (entry.rating.startsWith('👍')) return 2;
  if (entry.rating.startsWith('👎')) return -1;
  return 0;
}

export interface SeriesItem {
  film: Film;
  order: number;
  label: string;
}

export interface SeriesGroup {
  seriesKey: string;
  seriesName: string;
  items: SeriesItem[];
}

function normalizeSeriesKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/gi, ' ')
    .trim();
}

export function extractSeriesInfo(film: Film): {
  seriesKey: string;
  seriesName: string;
  order: number;
  label: string;
} | null {
  const title = (film.title || '').trim();

  if (film.series && film.series.trim()) {
    const sName = film.series.trim();
    const numMatch = title.match(/(?:Vol\.?|Folge|Episode|Ep\.?|Part|Teil|S\d+E)\s*(\d+)/i);
    const order = numMatch ? Number.parseInt(numMatch[1], 10) : 999;
    return {
      seriesKey: normalizeSeriesKey(sName),
      seriesName: sName,
      order,
      label: numMatch ? numMatch[0] : film.episodes || title,
    };
  }

  // Pattern 1: "... Vol. 1 ..." / "... Volume 2 ..."
  const volMatch = title.match(/^(.+?)\s+(?:Vol\.?|Volume)\s*(\d+)(?:\s*[–\-:|].*)?$/i);
  if (volMatch) {
    const seriesName = volMatch[1].trim().replace(/[–\-:|]+$/, '').trim();
    const num = Number.parseInt(volMatch[2], 10);
    if (seriesName.length >= 3) {
      return {
        seriesKey: normalizeSeriesKey(seriesName),
        seriesName,
        order: num,
        label: `Vol. ${num}`,
      };
    }
  }

  // Pattern 2: "... – S1E1: ..."
  const seMatch = title.match(/^(.+?)\s*[–\-:|]\s*S(\d+)E(\d+)(.*)$/i);
  if (seMatch) {
    const seriesName = seMatch[1].trim();
    const s = Number.parseInt(seMatch[2], 10);
    const e = Number.parseInt(seMatch[3], 10);
    if (seriesName.length >= 2) {
      return {
        seriesKey: normalizeSeriesKey(seriesName),
        seriesName,
        order: s * 1000 + e,
        label: `S${s}E${e}`,
      };
    }
  }

  // Pattern 3: "... – Folge 1 ..." / "... – Episode 1 ..." / "... – Part 1 ..." / "... – Teil 1 ..." / "... – Episoden 1–3 ..."
  const epMatch = title.match(
    /^(.+?)\s*[–\-:|]\s*(Folge|Episode|Episoden|Ep\.?|Part|Teil)\s*(\d+)(?:[–\-](\d+))?(.*)$/i
  );
  if (epMatch) {
    const seriesName = epMatch[1].trim();
    const kind = epMatch[2];
    const num = Number.parseInt(epMatch[3], 10);
    const endNum = epMatch[4] ? `–${epMatch[4]}` : '';
    if (seriesName.length >= 2) {
      return {
        seriesKey: normalizeSeriesKey(seriesName),
        seriesName,
        order: num,
        label: `${kind} ${num}${endNum}`,
      };
    }
  }

  return null;
}

export function buildSeriesMap(films: Film[]): Map<string, SeriesGroup> {
  const map = new Map<string, SeriesGroup>();

  for (const film of films) {
    const info = extractSeriesInfo(film);
    if (!info || !info.seriesKey) continue;
    let group = map.get(info.seriesKey);
    if (!group) {
      group = {
        seriesKey: info.seriesKey,
        seriesName: info.seriesName,
        items: [],
      };
      map.set(info.seriesKey, group);
    }
    group.items.push({
      film,
      order: info.order,
      label: info.label,
    });
  }

  for (const group of map.values()) {
    group.items.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      return a.film.title.localeCompare(b.film.title, 'de');
    });
  }

  return map;
}
