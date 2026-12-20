import type { CustomSource, UserStateResponse } from '../model/film';

const WATCHLIST_KEY = 'ki-film-scout-watchlist-v1';
const SKIPPED_KEY = 'ki-film-scout-skipped-v1';
const AUTOPLAY_KEY = 'ki-film-scout-autoplay-v1';
const HIDE_WATCHED_KEY = 'ki-film-scout-hide-watched-v1';
const PIN_TOKEN_KEY = 'ki-film-scout-pin-token-v1';
const SOURCES_KEY = 'kinoflow-sources-v1';

export function loadLocalWatchlistIds(): string[] {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLocalWatchlistIds(ids: string[]): string[] {
  const unique = Array.from(new Set(ids));
  try {
    window.localStorage.setItem(WATCHLIST_KEY, JSON.stringify(unique));
  } catch {
    // ignore quota errors
  }
  return unique;
}

export function loadAutoplayPref(): boolean {
  try {
    return window.localStorage.getItem(AUTOPLAY_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveAutoplayPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTOPLAY_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

export function loadHideWatchedPref(): boolean {
  try {
    return window.localStorage.getItem(HIDE_WATCHED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveHideWatchedPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(HIDE_WATCHED_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

export function loadPinSessionToken(): string | null {
  try {
    return window.sessionStorage.getItem(PIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function savePinSessionToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(PIN_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(PIN_TOKEN_KEY);
    }
  } catch {
    // ignore
  }
}

export async function fetchServerUserState(): Promise<UserStateResponse | null> {
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as UserStateResponse;
    if (!data || typeof data !== 'object') return null;
    return {
      watchedIds: Array.isArray(data.watchedIds) ? data.watchedIds : [],
      watchlistIds: Array.isArray(data.watchlistIds) ? data.watchlistIds : [],
      skippedIds: Array.isArray(data.skippedIds) ? data.skippedIds : [],
      sources: Array.isArray(data.sources) ? data.sources : [],
      pinConfigured: Boolean(data.pinConfigured),
      pinScope: data.pinScope === 'adult' || data.pinScope === 'all' ? data.pinScope : 'off',
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export async function syncWatchedToggle(filmId: string, watched: boolean): Promise<string[] | null> {
  try {
    const res = await fetch('/api/state/watched', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filmId, watched }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; watchedIds?: string[] };
    return Array.isArray(data.watchedIds) ? data.watchedIds : null;
  } catch {
    return null;
  }
}

export async function syncWatchedBulkAdd(addIds: string[]): Promise<string[] | null> {
  if (addIds.length === 0) return null;
  try {
    const res = await fetch('/api/state/watched', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addIds }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; watchedIds?: string[] };
    return Array.isArray(data.watchedIds) ? data.watchedIds : null;
  } catch {
    return null;
  }
}

export async function syncWatchlistToggle(filmId: string, saved: boolean): Promise<string[] | null> {
  try {
    const res = await fetch('/api/state/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filmId, saved }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; watchlistIds?: string[] };
    return Array.isArray(data.watchlistIds) ? data.watchlistIds : null;
  } catch {
    return null;
  }
}

export async function syncWatchlistBulkAdd(addIds: string[]): Promise<string[] | null> {
  if (addIds.length === 0) return null;
  try {
    const res = await fetch('/api/state/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addIds }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; watchlistIds?: string[] };
    return Array.isArray(data.watchlistIds) ? data.watchlistIds : null;
  } catch {
    return null;
  }
}

export function loadLocalSkippedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(SKIPPED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLocalSkippedIds(ids: string[]): string[] {
  const unique = Array.from(new Set(ids));
  try {
    window.localStorage.setItem(SKIPPED_KEY, JSON.stringify(unique));
  } catch {
    // ignore quota errors
  }
  return unique;
}

export async function syncSkippedToggle(itemId: string, skipped: boolean): Promise<string[] | null> {
  try {
    const res = await fetch('/api/state/skipped', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId, skipped }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; skippedIds?: string[] };
    return Array.isArray(data.skippedIds) ? data.skippedIds : null;
  } catch {
    return null;
  }
}

export async function syncSkippedBulkAdd(addIds: string[]): Promise<string[] | null> {
  if (addIds.length === 0) return null;
  try {
    const res = await fetch('/api/state/skipped', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addIds }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; skippedIds?: string[] };
    return Array.isArray(data.skippedIds) ? data.skippedIds : null;
  } catch {
    return null;
  }
}

export async function syncSkippedReset(): Promise<string[] | null> {
  try {
    const res = await fetch('/api/state/skipped', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset: true }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; skippedIds?: string[] };
    return Array.isArray(data.skippedIds) ? data.skippedIds : null;
  } catch {
    return null;
  }
}


export function loadLocalSources(): CustomSource[] {
  try {
    const raw = window.localStorage.getItem(SOURCES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is CustomSource =>
        Boolean(x) && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.url === 'string'
    );
  } catch {
    return [];
  }
}

export function saveLocalSources(sources: CustomSource[]): CustomSource[] {
  try {
    window.localStorage.setItem(SOURCES_KEY, JSON.stringify(sources));
  } catch {
    // ignore quota errors
  }
  return sources;
}

export async function syncAddSource(source: { name: string; url: string; note?: string }): Promise<CustomSource[] | null> {
  try {
    const res = await fetch('/api/state/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ add: source }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; sources?: CustomSource[] };
    return Array.isArray(data.sources) ? data.sources : null;
  } catch {
    return null;
  }
}

export async function syncRemoveSource(removeId: string): Promise<CustomSource[] | null> {
  try {
    const res = await fetch('/api/state/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ removeId }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; sources?: CustomSource[] };
    return Array.isArray(data.sources) ? data.sources : null;
  } catch {
    return null;
  }
}
