import { useEffect, useState } from 'react';
import type { AdultRating, EpornerVideo, LiveChannel } from '../model/liveTv';

// v30: Eporner-Clips in der Oberflaeche deaktiviert. Auf true setzen, um sie wieder anzuzeigen.
// Server-Endpunkte und gespeicherte Bewertungen bleiben erhalten.
export const ADULT_CLIPS_ENABLED = false;

export type MixClip = EpornerVideo & { mixGroup?: string };

export type AdultTileItem =
  | { kind: 'live'; key: string; channel: LiveChannel; gay: boolean }
  | { kind: 'clip'; key: string; video: MixClip; gay: boolean };

export type WallItem =
  | { kind: 'channel'; key: string; channel: LiveChannel }
  | { kind: 'adultLive'; key: string; channel: LiveChannel }
  | { kind: 'clip'; key: string; video: MixClip };

export function epornerKey(videoId: string): string {
  return 'eporner:' + videoId;
}

export function isAdultChannelLike(ch: LiveChannel): boolean {
  if (ch.country === 'ADULT') return true;
  const cat = (ch.category || '').toLowerCase();
  const name = (ch.name || '').toLowerCase();
  return cat.includes('18+') || name.includes('18+');
}

export function isLesbianChannel(ch: LiveChannel): boolean {
  return ch.id === 'adult-lesbian-live' || /lesbian/i.test(ch.name || '');
}

export function isGayChannel(ch: LiveChannel): boolean {
  return ch.adultGroup === 'gay' || /\bgay\b/i.test(ch.name || '');
}

export function isGayClip(v: MixClip): boolean {
  return v.mixGroup === 'gay';
}

// ---------- Porno-Kacheln einstreuen (Einstellung, Standard AN) ----------
export const SPRINKLE_KEY = 'kinoflow_adult_sprinkle_v1';
const SPRINKLE_EVENT = 'kinoflow-adult-sprinkle';

export function loadSprinklePref(): boolean {
  try {
    return localStorage.getItem(SPRINKLE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function saveSprinklePref(on: boolean): void {
  try {
    localStorage.setItem(SPRINKLE_KEY, on ? '1' : '0');
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(SPRINKLE_EVENT, { detail: on }));
}

export function useSprinklePref(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(() => loadSprinklePref());
  useEffect(() => {
    const handler = (e: Event) => setOn(Boolean((e as CustomEvent).detail));
    const storage = (e: StorageEvent) => {
      if (e.key === SPRINKLE_KEY) setOn(loadSprinklePref());
    };
    window.addEventListener(SPRINKLE_EVENT, handler);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener(SPRINKLE_EVENT, handler);
      window.removeEventListener('storage', storage);
    };
  }, []);
  return [on, saveSprinklePref];
}


// ---------- v24: 18+-Daten erst nach dem Start laden ----------
// Der gemischte 18+-Pool wird nicht mehr auf dem kritischen Startpfad geladen,
// sondern erst, wenn der Hauptplayer laeuft (oder nach kurzer Wartezeit),
// bzw. sofort, wenn eine Kachelwand geoeffnet wird.
let adultReady = false;
let adultReadyPromise: Promise<void> | null = null;
let adultReadyResolve: (() => void) | null = null;
let adultGateStarted = false;

export function releaseAdultLoad(): void {
  if (adultReady) return;
  adultReady = true;
  if (adultReadyResolve) adultReadyResolve();
}

function whenAdultReady(): Promise<void> {
  if (adultReady) return Promise.resolve();
  if (!adultReadyPromise) {
    adultReadyPromise = new Promise<void>((resolve) => {
      adultReadyResolve = resolve;
    });
  }
  if (!adultGateStarted && typeof window !== 'undefined') {
    adultGateStarted = true;
    const onPlaying = (e: Event) => {
      const t = e.target as HTMLVideoElement | null;
      // Nur der Hauptplayer (mit Ton), keine stummen Kachel-Vorschauen
      if (t && t.tagName === 'VIDEO' && !t.muted && t.classList.contains('kfPlayerStage__video')) {
        document.removeEventListener('playing', onPlaying, true);
        window.setTimeout(releaseAdultLoad, 300);
      }
    };
    document.addEventListener('playing', onPlaying, true);
    // Fallback (z. B. Filme-Tab ohne Autoplay)
    const fallback = () => window.setTimeout(releaseAdultLoad, 2500);
    if (document.readyState === 'complete') fallback();
    else window.addEventListener('load', fallback, { once: true });
    window.setTimeout(releaseAdultLoad, 8000);
  }
  return adultReadyPromise;
}

export function useAdultReady(): boolean {
  const [ready, setReady] = useState<boolean>(adultReady);
  useEffect(() => {
    if (ready) return;
    let cancelled = false;
    whenAdultReady().then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [ready]);
  return ready;
}

// ---------- Gemischter Clip-Pool ----------
let mixPromise: Promise<MixClip[]> | null = null;
let mixCache: MixClip[] | null = null;

export function fetchAdultMix(): Promise<MixClip[]> {
  if (!ADULT_CLIPS_ENABLED) return Promise.resolve([]);
  if (mixCache) return Promise.resolve(mixCache);
  if (!mixPromise) {
    mixPromise = whenAdultReady()
      .then(() => fetch('/api/nsfw/mix'))
      .then((r) => r.json())
      .then((data) => {
        const raw: MixClip[] = Array.isArray(data?.videos) ? data.videos : [];
        const vids: MixClip[] = raw.map((v) => {
          const thumbs = Array.isArray(v.thumbs) ? v.thumbs.filter(Boolean) : [];
          return { ...v, thumb: v.thumb || thumbs[0] || '', thumbs: thumbs.length ? thumbs : v.thumb ? [v.thumb] : [] };
        });
        if (vids.length > 0) mixCache = vids;
        else mixPromise = null;
        return vids;
      })
      .catch(() => {
        mixPromise = null;
        return [] as MixClip[];
      });
  }
  return mixPromise;
}

export function useAdultMix(enabled = true): MixClip[] {
  const [clips, setClips] = useState<MixClip[]>(() => mixCache || []);
  useEffect(() => {
    if (!enabled || clips.length > 0) return;
    let cancelled = false;
    fetchAdultMix().then((v) => {
      if (!cancelled) setClips(v);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, clips.length]);
  return clips;
}

// ---------- Adult-Kanalliste (fuer Filme-Bereich) ----------
let adultChannelsPromise: Promise<LiveChannel[]> | null = null;
let adultChannelsCache: LiveChannel[] | null = null;

export function useAdultChannels(enabled = true): LiveChannel[] {
  const [list, setList] = useState<LiveChannel[]>(() => adultChannelsCache || []);
  useEffect(() => {
    if (!enabled || list.length > 0) return;
    if (!adultChannelsPromise) {
      adultChannelsPromise = whenAdultReady()
        .then(() => fetch('/api/live-tv/channels'))
        .then((r) => r.json())
        .then((data) => {
          const all: LiveChannel[] = Array.isArray(data?.channels) ? data.channels : [];
          adultChannelsCache = all.filter((c) => isAdultChannelLike(c) && !isLesbianChannel(c));
          return adultChannelsCache;
        })
        .catch(() => {
          adultChannelsPromise = null;
          return [] as LiveChannel[];
        });
    }
    let cancelled = false;
    adultChannelsPromise.then((v) => {
      if (!cancelled) setList(v);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, list.length]);
  return list;
}

// ---------- Aufbau der gemischten Feeds ----------
function rotate<T>(arr: T[], by: number): T[] {
  if (arr.length === 0) return arr;
  const n = ((by % arr.length) + arr.length) % arr.length;
  return [...arr.slice(n), ...arr.slice(0, n)];
}

function pinTop<T>(items: T[], ratingOf: (t: T) => AdultRating | undefined): T[] {
  return [...items.filter((t) => ratingOf(t) === 'up'), ...items.filter((t) => ratingOf(t) !== 'up')];
}

/** Gewichtete Reihenfolge der Clip-Gruppen: Cuckold/Hotwife bevorzugt. */
const GROUP_PATTERN = ['cuckold', 'cuckold', 'bdsm', 'cuckold', 'hardcore', 'all', 'bdsm', 'cuckold', 'hardcore', 'all'];

function orderClips(clips: MixClip[], ratings: Record<string, AdultRating>): MixClip[] {
  const ok = clips.filter((v) => ratings[epornerKey(v.id)] !== 'down' && !/lesb/i.test(v.title || ''));
  const straight = ok.filter((v) => !isGayClip(v));
  const byGroup = new Map<string, MixClip[]>();
  for (const v of straight) {
    const g = v.mixGroup || 'all';
    const arr = byGroup.get(g) || [];
    arr.push(v);
    byGroup.set(g, arr);
  }
  const out: MixClip[] = [];
  let guard = 0;
  while ([...byGroup.values()].some((a) => a.length > 0) && guard < 5000) {
    const want = GROUP_PATTERN[guard % GROUP_PATTERN.length];
    guard++;
    let arr = byGroup.get(want);
    if (!arr || arr.length === 0) {
      arr = [...byGroup.values()].find((a) => a.length > 0);
    }
    if (arr && arr.length > 0) out.push(arr.shift() as MixClip);
  }
  return out;
}

function orderAdultLive(channels: LiveChannel[], ratings: Record<string, AdultRating>): LiveChannel[] {
  const ok = channels.filter(
    (c) => isAdultChannelLike(c) && !isLesbianChannel(c) && ratings[c.id] !== 'down'
  );
  // Cuckold zuerst, danach die uebrigen in Listenreihenfolge
  return [...ok].sort((a, b) => {
    const ra = a.adultGroup === 'cuckold' ? 0 : 1;
    const rb = b.adultGroup === 'cuckold' ? 0 : 1;
    return ra - rb;
  });
}

/**
 * 18+ Mischfeed: Live-Sender und Eporner-Clips abwechselnd,
 * Gay nur hin und wieder (etwa jede 7. Kachel), 👍 ganz vorne.
 */
export function buildAdultMixFeed(
  adultChannels: LiveChannel[],
  clips: MixClip[],
  ratings: Record<string, AdultRating>,
  opts: { topOnly?: boolean } = {}
): AdultTileItem[] {
  const live = orderAdultLive(adultChannels, ratings);
  const straightLive = live.filter((c) => !isGayChannel(c));
  const gayLive = live.filter((c) => isGayChannel(c));
  const orderedClips = ADULT_CLIPS_ENABLED ? orderClips(clips, ratings) : [];
  const straightClips = orderedClips.filter((v) => !isGayClip(v));
  const gayClips = orderedClips.filter((v) => isGayClip(v));

  const gayPool: AdultTileItem[] = [];
  {
    let gi = 0;
    let ci = 0;
    // Gay-Clips ueberwiegen, der eine Gay-Sender kommt ab und zu
    while (ci < gayClips.length || gi < gayLive.length) {
      if (ci < gayClips.length) {
        const v = gayClips[ci++];
        gayPool.push({ kind: 'clip', key: epornerKey(v.id), video: v, gay: true });
      }
      if (ci < gayClips.length) {
        const v = gayClips[ci++];
        gayPool.push({ kind: 'clip', key: epornerKey(v.id), video: v, gay: true });
      }
      if (gi < gayLive.length) {
        const c = gayLive[gi++];
        gayPool.push({ kind: 'live', key: c.id, channel: c, gay: true });
      }
    }
  }

  const out: AdultTileItem[] = [];
  let li = 0;
  let ci = 0;
  let gi = 0;
  let straightCount = 0;
  let gayEvery = 7;
  while (li < straightLive.length || ci < straightClips.length) {
    // Muster: Clip, Live, Clip, Clip, Live ... (Clips sind zahlreicher)
    const wantLive = straightCount % 3 === 1;
    let item: AdultTileItem | null = null;
    if (wantLive && li < straightLive.length) {
      const c = straightLive[li++];
      item = { kind: 'live', key: c.id, channel: c, gay: false };
    } else if (ci < straightClips.length) {
      const v = straightClips[ci++];
      item = { kind: 'clip', key: epornerKey(v.id), video: v, gay: false };
    } else if (li < straightLive.length) {
      const c = straightLive[li++];
      item = { kind: 'live', key: c.id, channel: c, gay: false };
    }
    if (!item) break;
    out.push(item);
    straightCount++;
    if (straightCount % (gayEvery - 1) === 0 && gi < gayPool.length) {
      out.push(gayPool[gi++]);
      gayEvery = gayEvery === 7 ? 8 : 7;
    }
  }

  // Ohne Clips auch verbleibende Live-Sender anzeigen.
  if (!ADULT_CLIPS_ENABLED) {
    while (gi < gayPool.length) out.push(gayPool[gi++]);
  }

  const isTop = (t: AdultTileItem) => ratings[t.key] === 'up';
  const top = out.filter(isTop);
  if (opts.topOnly) return top;
  return [...top, ...out.filter((t) => !isTop(t))];
}

/** Pool fuer das Einstreuen: abwechselnd Live-Sender und Clip, 👍 bevorzugt, nie 👎. */
export function buildSprinklePool(
  adultChannels: LiveChannel[],
  clips: MixClip[],
  ratings: Record<string, AdultRating>,
  seed = 0
): AdultTileItem[] {
  const feed = buildAdultMixFeed(adultChannels, clips, ratings);
  const top = feed.filter((t) => ratings[t.key] === 'up');
  const rest = feed.filter((t) => ratings[t.key] !== 'up');
  const lives = rotate(rest.filter((t) => t.kind === 'live'), seed);
  const clipItems = rotate(rest.filter((t) => t.kind === 'clip'), seed);
  const alt: AdultTileItem[] = [];
  let li = 0;
  let ci = 0;
  let wantLive = true;
  while (li < lives.length || ci < clipItems.length) {
    if ((wantLive && li < lives.length) || ci >= clipItems.length) alt.push(lives[li++]);
    else alt.push(clipItems[ci++]);
    wantLive = !wantLive;
  }
  // 👍 zuerst, ebenfalls abwechselnd
  const topLives = top.filter((t) => t.kind === 'live');
  const topClips = top.filter((t) => t.kind === 'clip');
  const topAlt: AdultTileItem[] = [];
  let a = 0;
  let b = 0;
  let wl = topLives.length > 0;
  while (a < topLives.length || b < topClips.length) {
    if ((wl && a < topLives.length) || b >= topClips.length) topAlt.push(topLives[a++]);
    else topAlt.push(topClips[b++]);
    wl = !wl;
  }
  return [...topAlt, ...alt];
}

/**
 * Streut nach jeweils 4 normalen Kacheln eine Porno-Kachel ein
 * (also jede 5. Kachel).
 */
export function sprinkleAdult<T>(
  normal: T[],
  pool: AdultTileItem[],
  toItem: (t: T) => WallItem,
  every = 4
): WallItem[] {
  const out: WallItem[] = [];
  let p = 0;
  normal.forEach((t, i) => {
    out.push(toItem(t));
    if ((i + 1) % every === 0 && p < pool.length) {
      const a = pool[p++];
      if (a.kind === 'live') out.push({ kind: 'adultLive', key: 'sp-' + a.key, channel: a.channel });
      else out.push({ kind: 'clip', key: 'sp-' + a.key, video: a.video });
    }
  });
  return out;
}

export function adultTileToWallItem(a: AdultTileItem): WallItem {
  if (a.kind === 'live') return { kind: 'adultLive', key: a.key, channel: a.channel };
  return { kind: 'clip', key: a.key, video: a.video };
}

export function adultRatingKeyOf(a: AdultTileItem | WallItem): string {
  if (a.kind === 'clip') return epornerKey(a.video.id);
  return a.channel.id;
}

export { pinTop };
