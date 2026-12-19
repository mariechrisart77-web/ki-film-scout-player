const STORAGE_KEY = 'ki-film-scout-watched-v1';

export function loadWatchedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveWatchedIds(ids: string[]): string[] {
  const unique = Array.from(new Set(ids));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(unique));
  } catch {
    // ignore storage quota errors
  }
  return unique;
}
