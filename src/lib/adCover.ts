import { useEffect, useState } from 'react';

export type AdCoverMode = 'off' | 'kombi' | 'blur' | 'mirror';
export type AdZoom = 0 | 8 | 15;

export interface AdCoverPrefs {
  mode: AdCoverMode;
  zoom: AdZoom;
}

/** Rechteck in Prozent des Videobilds. */
/** Behandlung eines Werbefelds: follow = globaler Modus, mirror = immer Spiegel, fill = Hintergrundfuellung, feather = weiche, halbtransparente Abdeckung */
export type AdTreat = 'follow' | 'mirror' | 'fill' | 'feather' | 'letters';

export interface AdRect {
  x: number;
  y: number;
  w: number;
  h: number;
  treat?: AdTreat;
}

export type AdLayout = 'mycam' | 'cuckold' | 'banner' | 'livecams' | 'passion' | 'pornclassic' | 'sunbeach';

export const AD_LAYOUTS: Record<AdLayout, AdRect[]> = {
  // AdultIPTV Standard: Logo oben links, QR unten links, "go to mycamtv.com", Figur unten rechts
  mycam: [
    { x: 3.0, y: 1.5, w: 13.6, h: 22.0 },
    { x: 2.8, y: 64.0, w: 16.2, h: 33.5, treat: 'mirror' },
    { x: 27.0, y: 75.5, w: 43.5, h: 13.0, treat: 'fill' },
    { x: 84.0, y: 74.0, w: 16.0, h: 26.0, treat: 'feather' },
  ],
  // Cuckold: zusaetzlich Banner "CUCKOLD SESSIONS" unten rechts, Pin-up darueber
  cuckold: [
    { x: 3.0, y: 1.5, w: 13.6, h: 22.0 },
    { x: 2.8, y: 64.0, w: 16.2, h: 33.5, treat: 'mirror' },
    { x: 27.0, y: 75.5, w: 43.5, h: 13.0, treat: 'fill' },
    { x: 83.5, y: 49.0, w: 16.5, h: 37.0, treat: 'feather' },
    { x: 67.5, y: 85.0, w: 32.5, h: 15.0 },
  ],
  // Gay / Asian: breiter Banner unten mit QR rechts
  banner: [{ x: 0, y: 68.5, w: 100, h: 31.5 }],
  // Live Cams: Werbung auf den schwarzen Seitenflaechen
  livecams: [
    { x: 0, y: 0, w: 34.8, h: 100 },
    { x: 65.2, y: 0, w: 34.8, h: 100 },
  ],
  passion: [
    { x: 6.0, y: 3.0, w: 16.0, h: 9.5 },
    { x: 88.5, y: 2.5, w: 6.5, h: 10.0 },
  ],
  pornclassic: [{ x: 86.0, y: 2.0, w: 12.0, h: 12.0 }],
  sunbeach: [
    { x: 85.0, y: 0.5, w: 14.5, h: 16.0 },
    { x: 12.5, y: 1.0, w: 16.0, h: 6.0 },
    { x: 83.0, y: 22.5, w: 17.0, h: 21.0 },
    { x: 83.0, y: 85.0, w: 17.0, h: 15.0 },
  ],
};

// v28: Der Schriftzug sitzt je Sender horizontal an einer anderen Stelle.
// Werte = linke Kante der rosa Schrift "mycamtv.com" in Prozent der Videobreite.
const KOMBI_PINK_X: Record<string, number> = {
  anal: 36.35,
  bigass: 39.48,
  bigdick: 37.71,
  blonde: 39.48,
  blowjob: 41.56,
  brunette: 37.19,
  compilation: 44.17,
  cuckold: 40.31,
  fetish: 42.92,
  gangbang: 42.92,
  hardcore: 40.31,
  interracial: 37.71,
  latina: 35.1,
  milf: 44.48,
  pornstar: 42.08,
  pov: 36.35,
  rough: 37.71,
  russian: 41.56,
  threesome: 42.92,
};

/** Kombi auf mycamtv-Sendern: nur QR-Karte (Spiegel) und ein enger Streifen ueber dem Schriftzug. */
export function kombiRects(layout: AdLayout, channelId?: string): AdRect[] | null {
  if (layout !== 'mycam' && layout !== 'cuckold') return null;
  const slug = (channelId || '').replace(/^adult-/, '').replace(/-live$/, '');
  const pink = KOMBI_PINK_X[slug] ?? KOMBI_PINK_X.hardcore;
  return AD_LAYOUTS[layout].flatMap((r): AdRect[] => {
    // v29 Kombi: nur Spiegel ueber dem QR-Code und einzelne Buchstaben des Schriftzugs.
    // Keine Abdeckung auf Logo, Figur oder irgendeinem Bereich unten rechts.
    if (r.treat === 'mirror') return [r];
    if (r.treat === 'fill') {
      // Nur der Leseausschnitt; gezeichnet werden ausschliesslich die Buchstabenpixel.
      return [{ x: 540 / 19.2 + pink - 40.3125, y: 840 / 10.8, w: 800 / 19.2, h: 100 / 10.8, treat: 'letters' }];
    }
    return [];
  });
}

const MODE_KEY = 'kinoflow_adcover_mode_v26';
const ZOOM_KEY = 'kinoflow_adcover_zoom_v26';
const EVENT = 'kinoflow-adcover-change';

const MIGRATED_KEY = 'kinoflow_adcover_kombi_v27';

function isMode(m: string | null): m is AdCoverMode {
  return m === 'off' || m === 'kombi' || m === 'blur' || m === 'mirror';
}

export function loadAdCoverPrefs(): AdCoverPrefs {
  // v27: "Kombi" (Logo wie bisher, QR-Karte immer Spiegel, Schriftzug Hintergrundfuellung,
  // Pin-up kleine weiche Abdeckung) ist Standard. Alte v26-Werte wandern einmalig auf Kombi,
  // ausser der Nutzer hat ausdruecklich "Aus" gewaehlt.
  let mode: AdCoverMode = 'kombi';
  let zoom: AdZoom = 8;
  try {
    const m = localStorage.getItem(MODE_KEY);
    if (!localStorage.getItem(MIGRATED_KEY)) {
      mode = m === 'off' ? 'off' : 'kombi';
      localStorage.setItem(MODE_KEY, mode);
      localStorage.setItem(MIGRATED_KEY, '1');
    } else if (isMode(m)) {
      mode = m;
    }
    const z = Number(localStorage.getItem(ZOOM_KEY));
    if (localStorage.getItem(ZOOM_KEY) !== null && (z === 0 || z === 8 || z === 15)) zoom = z as AdZoom;
  } catch {
    // ignore
  }
  return { mode, zoom };
}

export function saveAdCoverPrefs(next: Partial<AdCoverPrefs>) {
  const cur = loadAdCoverPrefs();
  const merged = { ...cur, ...next };
  try {
    localStorage.setItem(MODE_KEY, merged.mode);
    localStorage.setItem(ZOOM_KEY, String(merged.zoom));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: merged }));
}

export function useAdCoverPrefs(): [AdCoverPrefs, (next: Partial<AdCoverPrefs>) => void] {
  const [prefs, setPrefs] = useState<AdCoverPrefs>(() => loadAdCoverPrefs());
  useEffect(() => {
    const handler = (e: Event) => setPrefs((e as CustomEvent).detail as AdCoverPrefs);
    const storage = (e: StorageEvent) => {
      if (e.key === MODE_KEY || e.key === ZOOM_KEY) setPrefs(loadAdCoverPrefs());
    };
    window.addEventListener(EVENT, handler);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener(EVENT, handler);
      window.removeEventListener('storage', storage);
    };
  }, []);
  return [prefs, saveAdCoverPrefs];
}

export function adLayoutOf(channel?: { adLayout?: string; source?: string; id?: string } | null): AdLayout | null {
  if (!channel) return null;
  const l = channel.adLayout as AdLayout | undefined;
  if (l && AD_LAYOUTS[l]) return l;
  return null;
}

/** Same-origin Proxy-URL, damit Canvas-Frames nicht "tainted" sind. */
export function proxiedStreamUrl(url: string): string {
  if (!url || url.startsWith('/')) return url;
  return '/api/live-tv/hls-proxy?url=' + encodeURIComponent(url);
}

export interface RenderedRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Lage des tatsaechlich gezeichneten Videobilds innerhalb des Video-Elements
 * (object-fit contain/cover) plus optionaler CSS-Zoom um die Mitte.
 */
export function renderedVideoRect(
  video: HTMLVideoElement,
  stage: HTMLElement,
  fit: 'contain' | 'cover',
  zoomPct: number
): RenderedRect | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  // Layout-Groesse ohne CSS-Transform (getBoundingClientRect waere durch den Zoom vergroessert)
  const ew = video.offsetWidth;
  const eh = video.offsetHeight;
  if (!ew || !eh) return null;
  let ox = 0;
  let oy = 0;
  let node: HTMLElement | null = video;
  while (node && node !== stage) {
    ox += node.offsetLeft;
    oy += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  const scale = fit === 'cover' ? Math.max(ew / vw, eh / vh) : Math.min(ew / vw, eh / vh);
  let width = vw * scale;
  let height = vh * scale;
  let left = ox + (ew - width) / 2;
  let top = oy + (eh - height) / 2;
  const z = 1 + zoomPct / 100;
  if (z !== 1) {
    const cx = ox + ew / 2;
    const cy = oy + eh / 2;
    left = cx + (left - cx) * z;
    top = cy + (top - cy) * z;
    width *= z;
    height *= z;
  }
  return { left, top, width, height };
}
