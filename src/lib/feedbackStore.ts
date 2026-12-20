import type { FeedbackEntry } from '../model/film';

const STORAGE_KEY = 'ki-film-scout:feedback:v1';

export function loadLocalFeedback(): Record<string, FeedbackEntry> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, FeedbackEntry>;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveLocalFeedbackMap(map: Record<string, FeedbackEntry>): Record<string, FeedbackEntry> {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
  return map;
}

export function saveLocalFeedbackEntry(entry: FeedbackEntry): Record<string, FeedbackEntry> {
  const current = loadLocalFeedback();
  const next = { ...current, [entry.filmId]: entry };
  return saveLocalFeedbackMap(next);
}

export async function fetchServerFeedbackMap(
  localMap: Record<string, FeedbackEntry>
): Promise<Record<string, FeedbackEntry>> {
  try {
    const res = await fetch('/api/feedback', { cache: 'no-cache' });
    if (!res.ok) return localMap;
    const serverEntries = (await res.json()) as FeedbackEntry[];
    if (!Array.isArray(serverEntries) || serverEntries.length === 0) {
      return localMap;
    }
    const merged: Record<string, FeedbackEntry> = { ...localMap };
    // Server entries are sorted newest-first, so iterate oldest-to-newest to keep latest per filmId
    for (let i = serverEntries.length - 1; i >= 0; i -= 1) {
      const item = serverEntries[i];
      if (!item || !item.filmId) continue;
      const existing = merged[item.filmId];
      if (!existing || (item.createdAt && (!existing.createdAt || item.createdAt >= existing.createdAt))) {
        merged[item.filmId] = item;
      }
    }
    return saveLocalFeedbackMap(merged);
  } catch {
    return localMap;
  }
}

export async function exportFeedbackJson(localMap: Record<string, FeedbackEntry>): Promise<void> {
  let entries: FeedbackEntry[] = Object.values(localMap);
  try {
    const res = await fetch('/api/feedback');
    if (res.ok) {
      const serverEntries = (await res.json()) as FeedbackEntry[];
      if (Array.isArray(serverEntries) && serverEntries.length > 0) {
        const merged = new Map<string, FeedbackEntry>();
        for (const item of serverEntries) {
          merged.set(item.id || `${item.filmId}-${item.createdAt}`, item);
        }
        for (const item of Object.values(localMap)) {
          const key = item.id || `${item.filmId}-${item.createdAt}`;
          if (!merged.has(key)) merged.set(key, item);
        }
        entries = Array.from(merged.values());
      }
    }
  } catch {
    // Fall back to local entries
  }

  const blob = new Blob([JSON.stringify(entries, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ki-film-scout-feedback-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
