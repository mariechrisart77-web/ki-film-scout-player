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

export function saveLocalFeedbackEntry(entry: FeedbackEntry): Record<string, FeedbackEntry> {
  const current = loadLocalFeedback();
  const next = { ...current, [entry.filmId]: entry };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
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
