import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  platformName,
  type FeedbackEntry,
  type FeedbackRating,
  type Film,
} from '../model/film';
import {
  DMAX_YOUTUBE_EPISODES,
  type DmaxEpgResponse,
  type DmaxYoutubeEpisode,
  type LiveChannel,
  type LiveScanResponse,
} from '../model/liveTv';
import {
  fetchLiveTvScan,
  loadCachedScanResult,
  loadCustomM3uChannels,
} from '../lib/liveTvStore';
import { extractSeriesInfo } from '../lib/filmUtils';
import HlsPlayer from './HlsPlayer';
import Thumb from './Thumb';

export type ZapSourceMix = 'all' | 'films' | 'live-tv' | 'dmax';

interface ZappingViewProps {
  films: Film[];
  adultMode: 'off' | 'all' | 'only';
  feedbackMap: Record<string, FeedbackEntry>;
  watchedIds: string[];
  watchlistIds: string[];
  skippedIds: string[];
  initialMix?: ZapSourceMix;
  onFeedbackSaved: (entry: FeedbackEntry) => void;
  onToggleWatchlist: (filmId: string) => void;
  onToggleWatched: (filmId: string) => void;
  onSkipItem: (itemId: string) => void;
  onResetSkipped: () => void;
  onOpenFilmDetail?: (film: Film) => void;
}

type ZapItem =
  | {
      kind: 'film';
      id: string;
      badge: string;
      title: string;
      subtitle: string;
      score: number;
      film: Film;
    }
  | {
      kind: 'dmax-yt';
      id: string;
      badge: string;
      title: string;
      subtitle: string;
      score: number;
      episode: DmaxYoutubeEpisode;
    }
  | {
      kind: 'dmax-live';
      id: string;
      badge: string;
      title: string;
      subtitle: string;
      score: number;
    }
  | {
      kind: 'live-tv';
      id: string;
      badge: string;
      title: string;
      subtitle: string;
      score: number;
      channel: LiveChannel;
    };

const SOURCE_MIX_OPTIONS: { id: ZapSourceMix; label: string }[] = [
  { id: 'all', label: '✨ Alles gemischt' },
  { id: 'films', label: '🎬 Nur Filme & Serien' },
  { id: 'live-tv', label: '📺 Nur Live-TV' },
  { id: 'dmax', label: '🚓 DMAX & Polizei' },
];

const TOP_CHANNEL_PATTERNS = [
  /^las*1/i,
  /^24h/i,
  /^teledeporte/i,
  /^las*2/i,
  /^dass*erste|^ard/i,
  /^zdf$/i,
  /^arte/i,
  /^3sat/i,
  /^phoenix/i,
  /^zdfs*neo|^zdfs*info/i,
  /^telemadrid|^canals*sur|^tv3|^3cat/i,
  /^clan/i,
];

function scoreChannel(ch: LiveChannel): number {
  let score = ch.country === 'ES' ? 35 : ch.country === 'DE' ? 32 : 28;
  for (let i = 0; i < TOP_CHANNEL_PATTERNS.length; i++) {
    if (TOP_CHANNEL_PATTERNS[i].test(ch.name)) {
      score += 50 - i * 3;
      break;
    }
  }
  if (ch.reachable) score += 15;
  if (typeof ch.latencyMs === 'number' && ch.latencyMs > 0) {
    score += Math.max(0, 12 - Math.floor(ch.latencyMs / 250));
  }
  return score;
}

function getFilmEmbedUrl(film: Film): string | null {
  if (!film.embeddable) return null;
  if (film.platform === 'youtube' && film.videoId) {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const params = new URLSearchParams({
      rel: '0',
      modestbranding: '1',
      autoplay: '1',
    });
    if (origin) params.set('origin', origin);
    return `https://www.youtube-nocookie.com/embed/${film.videoId}?${params.toString()}`;
  }
  if (film.platform === 'vimeo' && film.videoId) {
    return `https://player.vimeo.com/video/${film.videoId}?autoplay=1&dnt=1`;
  }
  if (film.embedUrl) {
    return film.embedUrl;
  }
  return null;
}

export default function ZappingView({
  films,
  adultMode,
  feedbackMap,
  watchedIds,
  watchlistIds,
  skippedIds,
  initialMix = 'all',
  onFeedbackSaved,
  onToggleWatchlist,
  onToggleWatched,
  onSkipItem,
  onResetSkipped,
  onOpenFilmDetail,
}: ZappingViewProps) {
  const [sourceMix, setSourceMix] = useState<ZapSourceMix>(initialMix);
  const [scanData, setScanData] = useState<LiveScanResponse | null>(() => loadCachedScanResult());
  const [scanning, setScanning] = useState(false);
  const [fallbackChannels, setFallbackChannels] = useState<LiveChannel[]>([]);
  const [customChannels, setCustomChannels] = useState<LiveChannel[]>(() =>
    loadCustomM3uChannels()
  );
  const [dmaxEpg, setDmaxEpg] = useState<DmaxEpgResponse | null>(null);

  const [currentId, setCurrentId] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [sessionSeenIds, setSessionSeenIds] = useState<string[]>([]);
  const [failedChannelIds, setFailedChannelIds] = useState<string[]>([]);
  const [toast, setToast] = useState<{ type: 'info' | 'ok' | 'warn'; text: string } | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setSourceMix(initialMix);
  }, [initialMix]);

  const showToast = useCallback((type: 'info' | 'ok' | 'warn', text: string) => {
    setToast({ type, text });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const runChannelScan = useCallback(
    async (force = false) => {
      setScanning(true);
      try {
        const res = await fetchLiveTvScan(force);
        if (res && res.ok) {
          setScanData(res);
          if (force) {
            showToast(
              'ok',
              `Sendersuchlauf fertig: ${res.reachableCount} von ${res.scanned} Sendern erreichbar.`
            );
          }
        } else if (force) {
          showToast('warn', 'Sendersuchlauf konnte gerade nicht abgeschlossen werden.');
        }
      } finally {
        setScanning(false);
      }
    },
    [showToast]
  );

  // Initial load: cached scan + DMAX EPG + fallback channels + custom M3U
  useEffect(() => {
    setCustomChannels(loadCustomM3uChannels());

    const cached = loadCachedScanResult();
    const isFresh =
      cached &&
      cached.scannedAt &&
      Date.now() - new Date(cached.scannedAt).getTime() < 25 * 60 * 1000;

    if (!isFresh) {
      runChannelScan(false);
    }

    fetch('/api/live-tv/channels')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.channels)) {
          setFallbackChannels(data.channels);
        }
      })
      .catch(() => {});

    fetch('/api/live-tv/dmax-epg')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: DmaxEpgResponse | null) => {
        if (data) setDmaxEpg(data);
      })
      .catch(() => {});
  }, [runChannelScan]);

  // Build ranked Zapping queue
  const queue = useMemo<ZapItem[]>(() => {
    const watchedSet = new Set(watchedIds);
    const skippedSet = new Set(skippedIds);
    const failedSet = new Set(failedChannelIds);

    // Genre affinity from positive ratings
    const genreBoost = new Map<string, number>();
    for (const entry of Object.values(feedbackMap)) {
      if (!entry || !entry.genre) continue;
      if (entry.rating === '🔥 Wie Planet 9') {
        genreBoost.set(entry.genre, (genreBoost.get(entry.genre) ?? 0) + 30);
      } else if (entry.rating === '👍 Gefällt mir') {
        genreBoost.set(entry.genre, (genreBoost.get(entry.genre) ?? 0) + 18);
      }
    }

    // 1. Films pool
    const filmItems: ZapItem[] = [];
    if (sourceMix === 'all' || sourceMix === 'films') {
      for (const film of films) {
        if (adultMode === 'off' && film.adult) continue;
        if (adultMode === 'only' && !film.adult) continue;
        if (watchedSet.has(film.id)) continue;
        if (skippedSet.has(film.id)) continue;
        const fb = feedbackMap[film.id];
        if (fb?.rating === '👎 Nicht mein Fall') continue;

        let score = 50;
        if (film.embeddable) score += 25;
        if (!fb) score += 10;
        if (fb?.rating === '🔥 Wie Planet 9') score += 16;
        if (fb?.rating === '👍 Gefällt mir') score += 10;
        score += genreBoost.get(film.genre) ?? 0;
        if (film.audioTracks.includes('DE') || film.audioTracks.includes('ES')) score += 12;
        const seriesInfo = extractSeriesInfo(film);
        if (seriesInfo || /folge|ep|staffel|serie|teil/i.test(`${film.title} ${film.episodes}`)) {
          score += 14;
        }
        if (watchlistIds.includes(film.id)) score += 10;

        filmItems.push({
          kind: 'film',
          id: film.id,
          badge: seriesInfo ? '📺 Serie' : '🎬 Film',
          title: film.title,
          subtitle: [film.genre, film.duration, film.language].filter(Boolean).join(' · '),
          score,
          film,
        });
      }
      filmItems.sort((a, b) => b.score - a.score);
    }

    // 2. DMAX pool
    const dmaxItems: ZapItem[] = [];
    if (sourceMix === 'all' || sourceMix === 'dmax') {
      for (const ep of DMAX_YOUTUBE_EPISODES) {
        if (skippedSet.has(ep.id)) continue;
        dmaxItems.push({
          kind: 'dmax-yt',
          id: ep.id,
          badge: '🚓 DMAX',
          title: `${ep.series}: ${ep.title}`,
          subtitle: `${ep.channel} · ${ep.language} · Offizielle Folge`,
          score: 78,
          episode: ep,
        });
      }
      if (!skippedSet.has('dmax-live-direct')) {
        const liveTitle = dmaxEpg?.current?.title
          ? `Jetzt live: ${dmaxEpg.current.title} (${dmaxEpg.current.startLocal}–${dmaxEpg.current.endLocal})`
          : 'DMAX España Livestream & Mediathek (091, Seprona, Control de Fronteras)';
        dmaxItems.push({
          kind: 'dmax-live',
          id: 'dmax-live-direct',
          badge: '🚓 DMAX Live',
          title: 'DMAX España – En Directo',
          subtitle: liveTitle,
          score: 72,
        });
      }
    }

    // 3. Live-TV pool (prefer verified scan channels!)
    const liveItems: ZapItem[] = [];
    if (sourceMix === 'all' || sourceMix === 'live-tv') {
      const baseLive =
        scanData && scanData.channels.length > 0 ? scanData.channels : fallbackChannels;
      const mergedLive = [...baseLive, ...customChannels];
      const seenUrl = new Set<string>();
      for (const ch of mergedLive) {
        if (skippedSet.has(ch.id) || failedSet.has(ch.id)) continue;
        if (seenUrl.has(ch.streamUrl)) continue;
        seenUrl.add(ch.streamUrl);
        const flag = ch.country === 'ES' ? '🇪🇸' : ch.country === 'DE' ? '🇩🇪' : '📁';
        liveItems.push({
          kind: 'live-tv',
          id: ch.id,
          badge: '📺 Live-TV',
          title: ch.name,
          subtitle: `${flag} ${ch.category} · ${ch.source}${ch.reachable ? ' · ✓ Geprüft' : ''}`,
          score: scoreChannel(ch),
          channel: ch,
        });
      }
      liveItems.sort((a, b) => b.score - a.score);
    }

    if (sourceMix === 'films') return filmItems;
    if (sourceMix === 'live-tv') return liveItems;
    if (sourceMix === 'dmax') return dmaxItems;

    // Smart interleaved mix for "✨ Alles gemischt"
    const mixed: ZapItem[] = [];
    let fi = 0;
    let di = 0;
    let li = 0;
    while (fi < filmItems.length || di < dmaxItems.length || li < liveItems.length) {
      if (fi < filmItems.length) mixed.push(filmItems[fi++]);
      if (li < liveItems.length) mixed.push(liveItems[li++]);
      if (di < dmaxItems.length) mixed.push(dmaxItems[di++]);
      if (fi < filmItems.length) mixed.push(filmItems[fi++]);
      if (li < liveItems.length) mixed.push(liveItems[li++]);
    }
    return mixed;
  }, [
    films,
    adultMode,
    feedbackMap,
    watchedIds,
    watchlistIds,
    skippedIds,
    failedChannelIds,
    sourceMix,
    scanData,
    fallbackChannels,
    customChannels,
    dmaxEpg,
  ]);

  // Keep currentId valid whenever queue or mix changes
  useEffect(() => {
    if (queue.length === 0) {
      setCurrentId(null);
      return;
    }
    if (!currentId || !queue.some((item) => item.id === currentId)) {
      const unseen = queue.find((item) => !sessionSeenIds.includes(item.id));
      setCurrentId((unseen ?? queue[0]).id);
    }
  }, [queue, currentId, sessionSeenIds]);

  const currentIndex = useMemo(() => {
    if (!currentId) return -1;
    return queue.findIndex((item) => item.id === currentId);
  }, [queue, currentId]);

  const currentItem = currentIndex >= 0 ? queue[currentIndex] : queue[0] ?? null;

  const upNextItems = useMemo(() => {
    if (queue.length <= 1 || currentIndex < 0) return [];
    const rotated = [...queue.slice(currentIndex + 1), ...queue.slice(0, currentIndex)];
    return rotated.slice(0, 5);
  }, [queue, currentIndex]);

  const advanceToNext = useCallback(
    (pushHistory = true) => {
      if (!currentItem || queue.length <= 1) return;
      if (pushHistory) {
        setHistory((prev) => [...prev.slice(-24), currentItem.id]);
      }
      setSessionSeenIds((prev) =>
        prev.includes(currentItem.id) ? prev : [...prev.slice(-60), currentItem.id]
      );
      const nextIdx = (currentIndex + 1) % queue.length;
      setCurrentId(queue[nextIdx].id);
    },
    [currentItem, currentIndex, queue]
  );

  const stepBack = useCallback(() => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const copy = [...prev];
      while (copy.length > 0) {
        const lastId = copy.pop()!;
        if (queue.some((item) => item.id === lastId)) {
          setCurrentId(lastId);
          break;
        }
      }
      return copy;
    });
  }, [queue]);

  const submitFilmFeedback = useCallback(
    async (film: Film, rating: FeedbackRating, note = '') => {
      const fallbackEntry: FeedbackEntry = {
        filmId: film.id,
        title: film.title,
        url: film.url,
        rating,
        note,
        genre: film.genre,
        language: film.language,
        date: new Date().toISOString().slice(0, 10),
        createdAt: new Date().toISOString(),
      };
      onFeedbackSaved(fallbackEntry);
      try {
        const res = await fetch('/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filmId: film.id,
            title: film.title,
            url: film.url,
            rating,
            note,
            genre: film.genre,
            language: film.language,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { entry?: FeedbackEntry };
          if (data.entry) onFeedbackSaved(data.entry);
        }
      } catch {
        // Local feedback is already saved
      }
    },
    [onFeedbackSaved]
  );

  const handleUninteresting = useCallback(() => {
    if (!currentItem) return;
    const itemToSkip = currentItem;

    // Pick next item before removing current from queue
    const remaining = queue.filter((it) => it.id !== itemToSkip.id);
    const nextItem =
      remaining.length > 0
        ? remaining[Math.min(currentIndex, remaining.length - 1)]
        : null;

    onSkipItem(itemToSkip.id);

    if (itemToSkip.kind === 'film') {
      submitFilmFeedback(itemToSkip.film, '👎 Nicht mein Fall', 'Im Zapping als uninteressant übersprungen');
      showToast('info', `„${itemToSkip.title}“ aussortiert & fürs Lernen gemerkt.`);
    } else {
      showToast('info', `„${itemToSkip.title}“ übersprungen.`);
    }

    setCurrentId(nextItem ? nextItem.id : null);
  }, [currentItem, currentIndex, queue, onSkipItem, submitFilmFeedback, showToast]);

  const handleLikeOrSave = useCallback(() => {
    if (!currentItem) return;
    if (currentItem.kind === 'film') {
      if (!watchlistIds.includes(currentItem.film.id)) {
        onToggleWatchlist(currentItem.film.id);
      }
      submitFilmFeedback(currentItem.film, '👍 Gefällt mir', '');
      showToast('ok', `👍 „${currentItem.title}“ gemerkt & positiv bewertet.`);
    } else {
      showToast('ok', `👍 „${currentItem.title}“ als Favorit vorgemerkt.`);
    }
  }, [currentItem, watchlistIds, onToggleWatchlist, submitFilmFeedback, showToast]);

  const handleLiveStreamFatalError = useCallback(
    (channel: LiveChannel) => {
      setFailedChannelIds((prev) => (prev.includes(channel.id) ? prev : [...prev, channel.id]));
      showToast(
        'warn',
        `Sender „${channel.name}“ nicht erreichbar – springe automatisch zum nächsten…`
      );
      const remaining = queue.filter((it) => it.id !== channel.id);
      if (remaining.length > 0) {
        const nextItem = remaining[Math.min(currentIndex, remaining.length - 1)];
        setCurrentId(nextItem.id);
      }
    },
    [queue, currentIndex, showToast]
  );

  // Desktop keyboard shortcuts: ArrowRight / ArrowLeft
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        advanceToNext(true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [advanceToNext, stepBack]);

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    swipeStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    const t = e.changedTouches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = Math.abs(t.clientY - start.y);
    if (dy > 50 || Math.abs(dx) < 60) return;
    if (dx < 0) {
      advanceToNext(true);
    } else {
      stepBack();
    }
  };

  const showScanButton = sourceMix === 'all' || sourceMix === 'live-tv';
  const scanTimeLabel = scanData?.scannedAt
    ? new Date(scanData.scannedAt).toLocaleTimeString('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="zapView">
      {/* Top Bar: Source Mix + Sendersuchlauf */}
      <section className="zapToolbar" aria-label="Zapping-Einstellungen">
        <div className="zapToolbar__top">
          <div>
            <h1 className="zapHeading">⚡ Zappen &amp; Sendersuchlauf</h1>
            <p className="zapSub">
              Durchzappen wie im Fernsehen: Tippe auf „Weiter“ oder „Uninteressant“ – tote Streams werden automatisch übersprungen.
            </p>
          </div>
          {showScanButton && (
            <button
              type="button"
              className="zapScanBtn"
              onClick={() => runChannelScan(true)}
              disabled={scanning}
            >
              {scanning ? '⏳ Suchlauf läuft…' : '🔍 Sendersuchlauf (Sender prüfen)'}
            </button>
          )}
        </div>

        <div className="zapMixRow" role="group" aria-label="Quellen-Mix">
          {SOURCE_MIX_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`chip ${sourceMix === opt.id ? 'chip--active' : ''}`}
              aria-pressed={sourceMix === opt.id}
              onClick={() => {
                setSourceMix(opt.id);
                setHistory([]);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="zapMetaBar">
          <span>
            {queue.length} {queue.length === 1 ? 'Treffer' : 'Treffer'} bereit
            {showScanButton && scanData && !scanning && (
              <>
                {' · '}
                <strong className="zapScanStat">
                  ✓ {scanData.reachableCount} von {scanData.scanned} Sendern erreichbar
                </strong>
                {scanTimeLabel ? ` (${scanTimeLabel})` : ''}
              </>
            )}
            {scanning && ' · ⏳ Prüfe Live-Sender…'}
          </span>

          {skippedIds.length > 0 && (
            <button
              type="button"
              className="zapResetLink"
              onClick={() => {
                onResetSkipped();
                showToast('ok', 'Alle übersprungenen Titel & Sender sind wieder drin.');
              }}
            >
              ↺ {skippedIds.length} übersprungene zurücksetzen
            </button>
          )}
        </div>
      </section>

      {toast && (
        <div className={`zapToast zapToast--${toast.type}`} role="status">
          <span>{toast.text}</span>
          <button
            type="button"
            className="refreshToast__close"
            onClick={() => setToast(null)}
            aria-label="Hinweis schließen"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Zapping Stage */}
      {!currentItem ? (
        <section className="stateBox">
          <div className="stateBox__icon">⚡</div>
          <h2>Keine weiteren Treffer in diesem Mix</h2>
          <p>
            Du hast alle verfügbaren Einträge in dieser Auswahl schon gesehen oder übersprungen.
          </p>
          <div className="zapEmptyActions">
            {sourceMix !== 'all' && (
              <button
                type="button"
                className="primaryCta"
                onClick={() => setSourceMix('all')}
              >
                ✨ Auf „Alles gemischt“ wechseln
              </button>
            )}
            {skippedIds.length > 0 && (
              <button
                type="button"
                className="liveSecondaryBtn"
                onClick={onResetSkipped}
              >
                ↺ Übersprungene zurücksetzen ({skippedIds.length})
              </button>
            )}
            {failedChannelIds.length > 0 && (
              <button
                type="button"
                className="liveSecondaryBtn"
                onClick={() => setFailedChannelIds([])}
              >
                🔄 Blockierte Sender erneut testen
              </button>
            )}
          </div>
        </section>
      ) : (
        <section className="zapCard" aria-label={`Aktuell: ${currentItem.title}`}>
          {/* Swipeable Header */}
          <div
            className="zapCard__header"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div className="zapCard__titleGroup">
              <span className={`zapTypeBadge zapTypeBadge--${currentItem.kind}`}>
                {currentItem.badge}
              </span>
              <div>
                <h2 className="zapCard__title">{currentItem.title}</h2>
                <p className="zapCard__sub">{currentItem.subtitle}</p>
              </div>
            </div>
            <div className="zapCard__headerActions">
              {currentItem.kind === 'film' && onOpenFilmDetail && (
                <button
                  type="button"
                  className="liveSecondaryBtn"
                  onClick={() => onOpenFilmDetail(currentItem.film)}
                >
                  Details
                </button>
              )}
              {currentItem.kind === 'film' && (
                <button
                  type="button"
                  className={`watchedToggleBtn ${
                    watchedIds.includes(currentItem.film.id) ? 'watchedToggleBtn--active' : ''
                  }`}
                  onClick={() => {
                    onToggleWatched(currentItem.film.id);
                    showToast('info', `„${currentItem.title}“ als gesehen markiert.`);
                    advanceToNext(false);
                  }}
                >
                  ✓ Gesehen
                </button>
              )}
            </div>
          </div>

          {/* Inline Player Stage */}
          <div className="zapStage">
            {currentItem.kind === 'film' && (() => {
              const url = getFilmEmbedUrl(currentItem.film);
              if (url) {
                return (
                  <iframe
                    key={currentItem.id}
                    src={url}
                    title={currentItem.title}
                    className="playerIframe"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                  />
                );
              }
              return (
                <div className="nonEmbeddable">
                  <Thumb film={currentItem.film} className="nonEmbeddable__bg" />
                  <div className="nonEmbeddable__overlay">
                    <span className="nonEmbeddable__badge">
                      Direkt auf {platformName(currentItem.film.platform)} ansehen
                    </span>
                    <h3>{currentItem.film.title}</h3>
                    <p>{currentItem.film.summary}</p>
                    <a
                      href={currentItem.film.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="primaryCta"
                    >
                      Auf {platformName(currentItem.film.platform)} öffnen ↗
                    </a>
                  </div>
                </div>
              );
            })()}

            {currentItem.kind === 'dmax-yt' && (
              <iframe
                key={currentItem.id}
                src={`https://www.youtube-nocookie.com/embed/${currentItem.episode.youtubeId}?autoplay=1&rel=0`}
                title={currentItem.title}
                className="playerIframe"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                allowFullScreen
              />
            )}

            {currentItem.kind === 'dmax-live' && (
              <div className="zapDmaxLiveStage">
                <span className="liveBadge">● DMAX ESPAÑA LIVE</span>
                <h3>{dmaxEpg?.current?.title || 'DMAX España – En Directo'}</h3>
                <p>
                  {dmaxEpg?.current
                    ? `Läuft jetzt (${dmaxEpg.current.startLocal}–${dmaxEpg.current.endLocal} Uhr Europe/Madrid)${
                        dmaxEpg.next
                          ? ` · Danach: ${dmaxEpg.next.title} (${dmaxEpg.next.startLocal})`
                          : ''
                      }`
                    : 'Offizieller, kostenloser DMAX-Livestream & Mediathek ohne Anmeldung.'}
                </p>
                <div className="zapDmaxLiveStage__btns">
                  <a
                    href="https://dmax.marca.com/en-directo"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="primaryCta"
                  >
                    ▶ DMAX En Directo öffnen ↗
                  </a>
                  <a
                    href="https://dmax.marca.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="liveSecondaryBtn"
                  >
                    Mediathek ↗
                  </a>
                </div>
              </div>
            )}

            {currentItem.kind === 'live-tv' && (
              <HlsPlayer
                key={currentItem.channel.id}
                channel={currentItem.channel}
                compact
                startupTimeoutMs={6000}
                onFatalError={() => handleLiveStreamFatalError(currentItem.channel)}
              />
            )}
          </div>

          {/* Thumb-Friendly Zapping Control Bar (also swipeable!) */}
          <div
            className="zapControls"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div className="zapControls__primary">
              <button
                type="button"
                className="zapBtn zapBtn--dislike"
                onClick={handleUninteresting}
              >
                <span className="zapBtn__icon">👎</span>
                <span>Uninteressant &amp; Weiter</span>
              </button>

              <button
                type="button"
                className="zapBtn zapBtn--next"
                onClick={() => advanceToNext(true)}
                disabled={queue.length <= 1}
              >
                <span>Weiter (Nächstes)</span>
                <span className="zapBtn__icon">⏭</span>
              </button>
            </div>

            <div className="zapControls__secondary">
              <button
                type="button"
                className="zapBtn zapBtn--back"
                onClick={stepBack}
                disabled={history.length === 0}
                title="Einen Schritt zurück (Pfeiltaste links)"
              >
                ⏮ Zurück
              </button>

              <button
                type="button"
                className={`zapBtn zapBtn--like ${
                  currentItem.kind === 'film' && watchlistIds.includes(currentItem.film.id)
                    ? 'zapBtn--likeActive'
                    : ''
                }`}
                onClick={handleLikeOrSave}
              >
                {currentItem.kind === 'film' && watchlistIds.includes(currentItem.film.id)
                  ? '👍 Gefällt mir · 🔖 Gemerkt'
                  : '👍 Gefällt mir / 🔖 Merken'}
              </button>
            </div>

            <p className="zapHint">
              Tipp: Auf dieser Leiste nach links wischen oder Pfeiltaste → drücken zum Weiterzappen.
            </p>
          </div>
        </section>
      )}

      {/* Compact "Als Nächstes in der Zapping-Liste" Strip */}
      {upNextItems.length > 0 && (
        <section className="zapUpNext" aria-label="Als Nächstes in der Zapping-Liste">
          <div className="zapUpNext__head">
            <h3>Als Nächstes in der Zapping-Liste</h3>
            <span className="zapUpNext__hint">Antippen zum direkten Springen</span>
          </div>
          <div className="zapUpNext__strip">
            {upNextItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="zapUpNextCard"
                onClick={() => {
                  if (currentItem) {
                    setHistory((prev) => [...prev.slice(-24), currentItem.id]);
                  }
                  setCurrentId(item.id);
                }}
              >
                <span className={`zapTypeBadge zapTypeBadge--${item.kind}`}>
                  {item.badge}
                </span>
                <strong className="zapUpNextCard__title">{item.title}</strong>
                <span className="zapUpNextCard__sub">{item.subtitle}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
