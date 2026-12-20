import type {
  AlertChannel,
  AlertsResponse,
  LiveChannel,
  LiveScanResponse,
  ProgramAlert,
} from '../model/liveTv';

const ALERTS_KEY = 'kfs_program_alerts_v1';
const ALERTS_TOUCHED_KEY = 'kfs_program_alerts_touched_v1';
const CUSTOM_M3U_KEY = 'kfs_custom_m3u_channels_v1';
const NOTIFY_ENABLED_KEY = 'kfs_alerts_browser_notify_v1';
const NOTIFIED_IDS_KEY = 'kfs_alerts_notified_ids_v1';
const SCAN_CACHE_KEY = 'kfs_live_tv_scan_v1';

export function loadLocalAlerts(): ProgramAlert[] | null {
  try {
    const raw = localStorage.getItem(ALERTS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLocalAlerts(alerts: ProgramAlert[], markTouched = false): void {
  try {
    localStorage.setItem(ALERTS_KEY, JSON.stringify(alerts));
    if (markTouched) {
      localStorage.setItem(ALERTS_TOUCHED_KEY, '1');
    }
  } catch {
    // ignore storage quota errors
  }
}

export function hasLocalAlertsTouched(): boolean {
  try {
    return localStorage.getItem(ALERTS_TOUCHED_KEY) === '1';
  } catch {
    return false;
  }
}

export async function fetchServerAlerts(): Promise<AlertsResponse | null> {
  try {
    const res = await fetch('/api/alerts', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as AlertsResponse;
  } catch {
    return null;
  }
}

export async function postAlertAction(
  payload:
    | { action: 'add'; keyword: string; channel: AlertChannel }
    | { action: 'toggle'; id: string; enabled: boolean }
    | { action: 'remove'; id: string }
    | { action: 'reset-defaults' }
    | { action: 'sync'; alerts: ProgramAlert[] }
): Promise<AlertsResponse | null> {
  try {
    const res = await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return (await res.json()) as AlertsResponse;
  } catch {
    return null;
  }
}

export function loadCustomM3uChannels(): LiveChannel[] {
  try {
    const raw = localStorage.getItem(CUSTOM_M3U_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomM3uChannels(channels: LiveChannel[]): void {
  try {
    localStorage.setItem(CUSTOM_M3U_KEY, JSON.stringify(channels));
  } catch {
    // ignore
  }
}

export function loadBrowserNotifyPref(): boolean {
  try {
    return localStorage.getItem(NOTIFY_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveBrowserNotifyPref(enabled: boolean): void {
  try {
    localStorage.setItem(NOTIFY_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export function hasBeenNotified(key: string): boolean {
  try {
    const raw = localStorage.getItem(NOTIFIED_IDS_KEY);
    if (!raw) return false;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.includes(key);
  } catch {
    return false;
  }
}

export function markAsNotified(key: string): void {
  try {
    const raw = localStorage.getItem(NOTIFIED_IDS_KEY);
    const arr: string[] = raw ? JSON.parse(raw) : [];
    if (!arr.includes(key)) {
      arr.unshift(key);
      localStorage.setItem(NOTIFIED_IDS_KEY, JSON.stringify(arr.slice(0, 80)));
    }
  } catch {
    // ignore
  }
}

export function parseM3uText(text: string): LiveChannel[] {
  const lines = String(text || '').split(/\r?\n/);
  const result: LiveChannel[] = [];
  let pending: { name: string; logo: string; category: string } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const nameMatch = line.match(/tvg-name="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const displayName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      pending = {
        name: displayName || (nameMatch ? nameMatch[1].trim() : ''),
        logo: logoMatch && /^https?:\/\//i.test(logoMatch[1]) ? logoMatch[1] : '',
        category: groupMatch ? groupMatch[1].trim() : 'Eigene M3U',
      };
    } else if (!line.startsWith('#')) {
      if (/^https?:\/\//i.test(line)) {
        const meta = pending ?? {
          name: `Stream ${result.length + 1}`,
          logo: '',
          category: 'Eigene M3U',
        };
        result.push({
          id: `custom-${Date.now()}-${result.length}`,
          name: meta.name || `Stream ${result.length + 1}`,
          country: 'CUSTOM',
          category: meta.category || 'Eigene M3U',
          logo: meta.logo,
          streamUrl: line,
          source: 'Eigene M3U',
        });
      }
      pending = null;
    }
  }
  return result;
}

export function loadCachedScanResult(): LiveScanResponse | null {
  try {
    const raw = localStorage.getItem(SCAN_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveScanResponse;
    if (!parsed || !Array.isArray(parsed.channels)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedScanResult(data: LiveScanResponse): void {
  try {
    localStorage.setItem(SCAN_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export async function fetchLiveTvScan(force = false): Promise<LiveScanResponse | null> {
  try {
    const url = force ? '/api/live-tv/scan?force=1' : '/api/live-tv/scan';
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as LiveScanResponse;
    if (data && data.ok && Array.isArray(data.channels)) {
      saveCachedScanResult(data);
    }
    return data;
  } catch {
    return null;
  }
}
