import { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import './App.css';
import './kinoflow.css';
import type { CustomSource, FeedbackEntry, Film, PlaybackProgressEntry, SortOption } from './model/film';
import {
  loadLocalFeedback,
  saveLocalFeedbackEntry,
  fetchServerFeedbackMap,
  exportFeedbackJson,
} from './lib/feedbackStore';
import { loadWatchedIds, saveWatchedIds } from './lib/watchedStore';
import {
  loadLocalWatchlistIds,
  saveLocalWatchlistIds,
  loadLocalSkippedIds,
  saveLocalSkippedIds,
  loadAutoplayPref,
  saveAutoplayPref,
  loadHideWatchedPref,
  saveHideWatchedPref,
  fetchServerUserState,
  syncWatchedToggle,
  syncWatchedBulkAdd,
  syncWatchlistToggle,
  syncWatchlistBulkAdd,
  syncSkippedToggle,
  syncSkippedBulkAdd,
  syncSkippedReset,
  loadLocalSources,
  saveLocalSources,
  syncAddSource,
  syncRemoveSource,
  loadLocalFavoriteChannels,
  saveLocalFavoriteChannels,
  syncFavoriteChannelToggle,
  loadLocalAdultRatings,
  saveLocalAdultRatings,
  syncAdultRating,
  type AdultRatingValue,
  loadLocalPlaybackProgress,
  saveLocalPlaybackProgress,
  syncPlaybackProgress,
  clearPlaybackProgress,
  isResumableProgress,
  formatProgressTime,
  progressPercent,
} from './lib/userStateStore';
import {
  buildSeriesMap,
  extractSeriesInfo,
  parseDurationToSeconds,
  ratingRank,
} from './lib/filmUtils';
import FilmCard from './components/FilmCard';
import Thumb from './components/Thumb';
import FilmDetail from './components/FilmDetail';
import FilmWallOverlay from './components/FilmWallOverlay';
import LiveTvView from './components/LiveTvView';
import { AdultMixCard } from './components/AdultMixCards';
import type { AdultPlayRequest } from './components/LiveWallOverlay';
import type { EpornerVideo, LiveChannel } from './model/liveTv';
import {
  buildSprinklePool,
  epornerKey,
  useAdultChannels,
  useAdultMix,
  useAdultReady,

  useSprinklePref,
  type AdultTileItem,
} from './lib/adultMix';
import ZappingView, { type ZapSourceMix } from './components/ZappingView';
import SourcesView from './components/SourcesView';

type TopTab = 'films' | 'zappen' | 'live-tv' | 'sources';
type MiniOwnerTab = 'films' | 'zappen' | 'live-tv' | null;
type AudioFilter = 'all' | 'DE' | 'ES' | 'EN_ONLY';
type AdultMode = 'off' | 'all' | 'only';

const CANONICAL_GENRES = [
  'Alle',
  'Action & Sci-Fi',
  'Thriller & Horror',
  'Drama & Fantasy',
  '18+ Realistisch',
  '18+ Manhwa / Animiert',
] as const;

function normalizeFilmGenre(film: Film): string {
  const g = (film.genre || '').toLowerCase();
  if (film.adult || g.includes('18+')) {
    if (g.includes('manhwa') || g.includes('animiert') || g.includes('anime')) {
      return '18+ Manhwa / Animiert';
    }
    return '18+ Realistisch';
  }
  if (g.includes('thriller') || g.includes('horror') || g.includes('dystopie')) {
    return 'Thriller & Horror';
  }
  if (g.includes('sci-fi') || g.includes('action')) {
    return 'Action & Sci-Fi';
  }
  return 'Drama & Fantasy';
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const SORT_OPTIONS: { id: SortOption; label: string }[] = [
  { id: 'recommended', label: 'Sortierung: Empfohlen' },
  { id: 'longest', label: 'Längste zuerst' },
  { id: 'shortest', label: 'Kürzeste zuerst' },
  { id: 'rating', label: 'Bewertung (🔥/👍 zuerst)' },
  { id: 'newest', label: 'Neueste zuerst' },
];

const isAdultGenre = (g: string) => g.startsWith('18+');

const AUDIO_FILTERS: { id: AudioFilter; label: string }[] = [
  { id: 'all', label: 'Alle Tonspuren' },
  { id: 'DE', label: 'DE-Tonspur' },
  { id: 'ES', label: 'ES-Tonspur' },
  { id: 'EN_ONLY', label: 'Nur Englisch' },
];

function readTabFromHash(): TopTab {
  const h = window.location.hash;
  if (h === '#films' || h.startsWith('#film=')) return 'films';
  if (h === '#zappen') return 'zappen';
  if (h === '#quellen') return 'sources';
  return 'live-tv';
}

function readFilmIdFromHash(): string | null {
  const hash = window.location.hash;
  if (hash.startsWith('#film=')) {
    return decodeURIComponent(hash.slice(6));
  }
  return null;
}

interface RefreshResponse {
  ok: boolean;
  removedCount: number;
  removedIds?: string[];
  addedFromQueueCount: number;
  remainingQueue: number;
  webhookTriggered: boolean;
  films: Film[];
  error?: string;
}

export default function App() {
  const [films, setFilms] = useState<Film[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [genreFilter, setGenreFilter] = useState<string>('Alle');
  const [audioFilter, setAudioFilter] = useState<AudioFilter>('all');
  const [adultMode, setAdultMode] = useState<AdultMode>('all');
  const [filmWallOpen, setFilmWallOpen] = useState(false);
  const [liveWallSignal, setLiveWallSignal] = useState(0);
  const [filmFilterSheetOpen, setFilmFilterSheetOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('recommended');
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [hideWatched, setHideWatched] = useState<boolean>(() => loadHideWatchedPref());

  const [activeTab, setActiveTab] = useState<TopTab>(() => readTabFromHash());
  const [selectedFilmId, setSelectedFilmId] = useState<string | null>(() => readFilmIdFromHash());
  const [autoStartPlayback, setAutoStartPlayback] = useState(false);
  const [autoplay, setAutoplay] = useState<boolean>(() => loadAutoplayPref());

  const [feedbackMap, setFeedbackMap] = useState<Record<string, FeedbackEntry>>(() =>
    loadLocalFeedback()
  );
  const [watchedIds, setWatchedIds] = useState<string[]>(() => loadWatchedIds());
  const [watchlistIds, setWatchlistIds] = useState<string[]>(() => loadLocalWatchlistIds());
  const [skippedIds, setSkippedIds] = useState<string[]>(() => loadLocalSkippedIds());
  const [sources, setSources] = useState<CustomSource[]>(() => loadLocalSources());
  const [favoriteChannels, setFavoriteChannels] = useState<string[]>(() => loadLocalFavoriteChannels());
  const [adultRatings, setAdultRatings] = useState<Record<string, AdultRatingValue>>(() => loadLocalAdultRatings());
  // v23: Porno-Kacheln in den normalen Film-Regalen + Wiedergabe im Live-Player
  const [sprinkleOn] = useSprinklePref();
  const adultReady = useAdultReady();
  const adultMixClips = useAdultMix(sprinkleOn && adultReady);
  const adultLiveChannels = useAdultChannels(sprinkleOn && adultReady);
  const [adultPlayRequest, setAdultPlayRequest] = useState<AdultPlayRequest | null>(null);
  const adultSprinklePool = useMemo(
    () => buildSprinklePool(adultLiveChannels, adultMixClips, adultRatings),
    [adultLiveChannels, adultMixClips, adultRatings]
  );
  const [playbackProgress, setPlaybackProgress] = useState<Record<string, PlaybackProgressEntry>>(() => loadLocalPlaybackProgress());
  const [miniOwnerTab, setMiniOwnerTab] = useState<MiniOwnerTab>(null);
  const [forceInlineSignal, setForceInlineSignal] = useState(0); void setForceInlineSignal;
  const [zapInitialMix, setZapInitialMix] = useState<ZapSourceMix>('all');
  const [notionConfigured, setNotionConfigured] = useState(false);



  // PWA install prompt
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(display-mode: standalone)').matches
      : false
  );

  const [refreshing, setRefreshing] = useState(false);
  const [refreshToast, setRefreshToast] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fetchFilms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/films');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Film[];
      setFilms(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unbekannter Fehler');
    } finally {
      setLoading(false);
    }
  }, []);

  // Startup: fetch films, server state (sync watched + watchlist + PIN), server feedback, healthz
  useEffect(() => {
    fetchFilms();

    fetch('/healthz')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.notionConfigured === 'boolean') {
          setNotionConfigured(data.notionConfigured);
        }
      })
      .catch(() => {});

    fetchServerFeedbackMap(loadLocalFeedback()).then((merged) => {
      setFeedbackMap(merged);
    });

    fetchServerUserState().then((serverState) => {
      if (!serverState) return;


      const localWatched = loadWatchedIds();
      const serverWatchedSet = new Set(serverState.watchedIds);
      const localOnlyWatched = localWatched.filter((id) => !serverWatchedSet.has(id));
      const mergedWatched = saveWatchedIds([...serverState.watchedIds, ...localOnlyWatched]);
      setWatchedIds(mergedWatched);
      if (localOnlyWatched.length > 0) {
        syncWatchedBulkAdd(localOnlyWatched);
      }

      const localWatchlist = loadLocalWatchlistIds();
      const serverWatchlistSet = new Set(serverState.watchlistIds);
      const localOnlyWatchlist = localWatchlist.filter((id) => !serverWatchlistSet.has(id));
      const mergedWatchlist = saveLocalWatchlistIds([
        ...serverState.watchlistIds,
        ...localOnlyWatchlist,
      ]);
      setWatchlistIds(mergedWatchlist);
      if (localOnlyWatchlist.length > 0) {
        syncWatchlistBulkAdd(localOnlyWatchlist);
      }

      const serverSkipped = Array.isArray(serverState.skippedIds) ? serverState.skippedIds : [];
      const localSkipped = loadLocalSkippedIds();
      const serverSkippedSet = new Set(serverSkipped);
      const localOnlySkipped = localSkipped.filter((id) => !serverSkippedSet.has(id));
      const mergedSkipped = saveLocalSkippedIds([...serverSkipped, ...localOnlySkipped]);
      setSkippedIds(mergedSkipped);
      if (localOnlySkipped.length > 0) {
        syncSkippedBulkAdd(localOnlySkipped);
      }

      const serverSources = Array.isArray(serverState.sources) ? serverState.sources : [];
      const localSources = loadLocalSources();
      if (serverSources.length > 0) {
        const serverIds = new Set(serverSources.map((s) => s.id));
        const mergedSources = saveLocalSources([
          ...serverSources,
          ...localSources.filter((s) => !serverIds.has(s.id)),
        ]);
        setSources(mergedSources);
      }

      const serverFavs = Array.isArray(serverState.favoriteChannels) ? serverState.favoriteChannels : [];
      const localFavs = loadLocalFavoriteChannels();
      const mergedFavs = saveLocalFavoriteChannels([...serverFavs, ...localFavs]);
      setFavoriteChannels(mergedFavs);

      const serverRatings =
        serverState.adultRatings && typeof serverState.adultRatings === 'object'
          ? serverState.adultRatings
          : {};
      const localRatings = loadLocalAdultRatings();
      const mergedRatings = saveLocalAdultRatings({ ...localRatings, ...serverRatings });
      setAdultRatings(mergedRatings);

      const serverProg =
        serverState.playbackProgress && typeof serverState.playbackProgress === 'object'
          ? serverState.playbackProgress
          : {};
      const localProg = loadLocalPlaybackProgress();
      const mergedProg: Record<string, PlaybackProgressEntry> = { ...serverProg };
      for (const [k, v] of Object.entries(localProg)) {
        if (!mergedProg[k] || (v.updatedAt || '') > (mergedProg[k].updatedAt || '')) {
          mergedProg[k] = v;
        }
      }
      saveLocalPlaybackProgress(mergedProg);
      setPlaybackProgress(mergedProg);
    });
  }, [fetchFilms]);

  // PWA beforeinstallprompt & display-mode listener
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const handleInstallPwa = useCallback(async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPrompt(null);
      }
    } catch {
      // ignore
    }
  }, [installPrompt]);

  useEffect(() => {
    const onHashChange = () => {
      setActiveTab(readTabFromHash());
      setSelectedFilmId(readFilmIdFromHash());
      setAutoStartPlayback(false);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handleSelectFilm = useCallback((film: Film, autoStart = false) => {
    setAutoStartPlayback(autoStart);
    setSelectedFilmId(film.id);
    window.location.hash = `film=${encodeURIComponent(film.id)}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleBack = useCallback(() => {
    setSelectedFilmId(null);
    setAutoStartPlayback(false);
    if (window.location.hash) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const handleFeedbackSaved = useCallback((entry: FeedbackEntry) => {
    setFeedbackMap(saveLocalFeedbackEntry(entry));
  }, []);

  const handleToggleWatched = useCallback((filmId: string) => {
    setWatchedIds((prev) => {
      const exists = prev.includes(filmId);
      const next = exists ? prev.filter((id) => id !== filmId) : [...prev, filmId];
      syncWatchedToggle(filmId, !exists).then((serverList) => {
        if (serverList) setWatchedIds(saveWatchedIds(serverList));
      });
      return saveWatchedIds(next);
    });
  }, []);

  const handleToggleWatchlist = useCallback((filmId: string) => {
    setWatchlistIds((prev) => {
      const exists = prev.includes(filmId);
      const next = exists ? prev.filter((id) => id !== filmId) : [...prev, filmId];
      syncWatchlistToggle(filmId, !exists).then((serverList) => {
        if (serverList) setWatchlistIds(saveLocalWatchlistIds(serverList));
      });
      return saveLocalWatchlistIds(next);
    });
  }, []);

  const handleSkipItem = useCallback((itemId: string) => {
    setSkippedIds((prev) => {
      if (prev.includes(itemId)) return prev;
      const next = saveLocalSkippedIds([...prev, itemId]);
      syncSkippedToggle(itemId, true).then((serverList) => {
        if (serverList) setSkippedIds(saveLocalSkippedIds(serverList));
      });
      return next;
    });
  }, []);

  const handleResetSkipped = useCallback(() => {
    setSkippedIds(saveLocalSkippedIds([]));
    syncSkippedReset();
  }, []);

  const handleToggleAutoplay = useCallback(() => {
    setAutoplay((prev) => {
      const next = !prev;
      saveAutoplayPref(next);
      return next;
    });
  }, []);

  const handleToggleHideWatched = useCallback(() => {
    setHideWatched((prev) => {
      const next = !prev;
      saveHideWatchedPref(next);
      return next;
    });
  }, []);

  const watchedInCatalogCount = useMemo(
    () => films.filter((f) => watchedIds.includes(f.id)).length,
    [films, watchedIds]
  );

  const watchlistInCatalogCount = useMemo(
    () => films.filter((f) => watchlistIds.includes(f.id)).length,
    [films, watchlistIds]
  );

  const seriesMap = useMemo(() => buildSeriesMap(films), [films]);

  const handleRefreshCatalog = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshToast(null);
    try {
      const res = await fetch('/api/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          watchedIds,
          currentIds: films.map((f) => f.id),
        }),
      });
      const data = (await res.json()) as RefreshResponse;
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      const nextFilms = Array.isArray(data.films) ? data.films : [];
      setFilms(nextFilms);

      const removedSet = new Set(data.removedIds ?? []);
      setWatchedIds((prev) => saveWatchedIds(prev.filter((id) => !removedSet.has(id))));

      if (selectedFilmId && removedSet.has(selectedFilmId)) {
        handleBack();
      }

      let msg = '';
      if (data.addedFromQueueCount > 0 && data.webhookTriggered) {
        msg = `${data.removedCount} alte Filme entfernt, ${data.addedFromQueueCount} neue geladen – Nachschub-Scout wurde außerdem automatisch gestartet.`;
      } else if (data.addedFromQueueCount > 0) {
        msg = `${data.removedCount} alte Filme entfernt, ${data.addedFromQueueCount} neue Filme sofort geladen.`;
      } else if (data.webhookTriggered) {
        msg = `${data.removedCount} alte Filme entfernt – KI-Film-Scout sucht gerade automatisch neue Filme und spielt sie in wenigen Minuten ein.`;
      } else {
        msg = `${data.removedCount} alte Filme entfernt. Nachschub wird beim nächsten Scout-Lauf ergänzt.`;
      }
      setRefreshToast({ type: 'success', text: msg });
    } catch (err) {
      setRefreshToast({
        type: 'error',
        text:
          err instanceof Error
            ? `Aktualisierung fehlgeschlagen: ${err.message}`
            : 'Aktualisierung fehlgeschlagen.',
      });
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, watchedIds, films, selectedFilmId, handleBack]);

  const genres = useMemo(() => {
    const present = new Set(films.map((f) => normalizeFilmGenre(f)));
    return CANONICAL_GENRES.filter((g) => g === 'Alle' || present.has(g));
  }, [films]);

  const applyAdultMode = useCallback((mode: AdultMode) => {
    setAdultMode(mode);
    setGenreFilter((g) => {
      if (mode === 'off' && isAdultGenre(g)) return 'Alle';
      if (mode === 'only' && g !== 'Alle' && !isAdultGenre(g)) return 'Alle';
      return g;
    });
  }, []);

  const changeAdultMode = applyAdultMode;

  const adultCount = useMemo(() => films.filter((f) => f.adult).length, [films]);

  const filteredFilms = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = films.filter((film) => {
      if (adultMode === 'off' && film.adult) return false;
      if (adultMode === 'only' && !film.adult) return false;
      if (genreFilter !== 'Alle' && normalizeFilmGenre(film) !== genreFilter) return false;
      if (watchlistOnly && !watchlistIds.includes(film.id)) return false;
      if (hideWatched && watchedIds.includes(film.id)) return false;
      if (!film.adult) {
        if (audioFilter === 'DE' && !film.audioTracks.includes('DE')) return false;
        if (audioFilter === 'ES' && !film.audioTracks.includes('ES')) return false;
        if (
          audioFilter === 'EN_ONLY' &&
          (film.audioTracks.includes('DE') || film.audioTracks.includes('ES'))
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        film.title.toLowerCase().includes(q) ||
        film.creator.toLowerCase().includes(q) ||
        film.genre.toLowerCase().includes(q) ||
        film.summary.toLowerCase().includes(q)
      );
    });

    if (sortBy === 'recommended') return list;

    const sorted = [...list];
    if (sortBy === 'longest') {
      sorted.sort((a, b) => parseDurationToSeconds(b.duration) - parseDurationToSeconds(a.duration));
    } else if (sortBy === 'shortest') {
      sorted.sort((a, b) => parseDurationToSeconds(a.duration) - parseDurationToSeconds(b.duration));
    } else if (sortBy === 'rating') {
      sorted.sort((a, b) => ratingRank(feedbackMap[b.id]) - ratingRank(feedbackMap[a.id]));
    } else if (sortBy === 'newest') {
      sorted.sort((a, b) => {
        if (a.addedAt && b.addedAt && a.addedAt !== b.addedAt) {
          return b.addedAt.localeCompare(a.addedAt);
        }
        if (b.year !== a.year) return b.year - a.year;
        return films.indexOf(b) - films.indexOf(a);
      });
    }
    return sorted;
  }, [
    films,
    genreFilter,
    audioFilter,
    search,
    adultMode,
    watchlistOnly,
    watchlistIds,
    hideWatched,
    watchedIds,
    sortBy,
    feedbackMap,
  ]);

  const activeFilmFilterCount = useMemo(() => {
    let n = 0;
    if (genreFilter !== 'Alle') n++;
    if (audioFilter !== 'all') n++;
    if (watchlistOnly) n++;
    if (hideWatched) n++;
    if (adultMode === 'only') n++;
    if (sortBy !== 'recommended') n++;
    return n;
  }, [genreFilter, audioFilter, watchlistOnly, hideWatched, adultMode, sortBy]);

  const hasActiveFilmFilters = search.trim().length > 0 || activeFilmFilterCount > 0;

  const filmShelves = useMemo(() => {
    const shelves: { id: string; title: string; items: Film[] }[] = [];
    const actionSciFi = films.filter((f) => !f.adult && normalizeFilmGenre(f) === 'Action & Sci-Fi');
    const thrillerHorror = films.filter((f) => !f.adult && normalizeFilmGenre(f) === 'Thriller & Horror');
    const withDe = films.filter(
      (f) => !f.adult && (f.audioTracks.includes('DE') || f.language.toLowerCase().includes('deutsch'))
    );
    const withEs = films.filter(
      (f) => !f.adult && (f.audioTracks.includes('ES') || f.language.toLowerCase().includes('span'))
    );
    const adultFilms = films.filter((f) => f.adult);
    const dramaFantasy = films.filter((f) => !f.adult && normalizeFilmGenre(f) === 'Drama & Fantasy');

    if (actionSciFi.length > 0) shelves.push({ id: 'action', title: '🔥 Action & Sci-Fi', items: actionSciFi });
    if (thrillerHorror.length > 0) shelves.push({ id: 'thriller', title: '🔪 Thriller & Mystery', items: thrillerHorror });
    if (withDe.length > 0) shelves.push({ id: 'de', title: '🇩🇪 Mit DE-Ton', items: withDe });
    if (withEs.length > 0) shelves.push({ id: 'es', title: '🇪🇸 Spanisch', items: withEs });
    if (adultFilms.length > 0) shelves.push({ id: 'adult', title: '🔞 18+ Auswahl', items: adultFilms });
    if (dramaFantasy.length > 0) shelves.push({ id: 'drama', title: '🎭 Drama & Fantasy', items: dramaFantasy });
    if (films.length > 0) shelves.push({ id: 'all', title: '🎬 Alle Filme', items: films });
    return shelves;
  }, [films]);

  const renderShelfFilm = (shelfId: string, film: Film) => {
                        const prog = playbackProgress[film.id];
                        const hasRes = isResumableProgress(prog);
                        const pct = hasRes ? progressPercent(prog) : 0;
                        const langTag =
                          film.audioTracks.filter((t) => t === 'DE' || t === 'ES').join('·') ||
                          film.language.slice(0, 2).toUpperCase();
                        const isWatched = watchedIds.includes(film.id);
                        return (
                          <button
                            key={`${shelfId}-${film.id}`}
                            type="button"
                            className={`kfShelfCard ${isWatched ? 'kfShelfCard--watched' : ''}`}
                            onClick={() => handleSelectFilm(film, false)}
                          >
                            <div className="kfShelfCard__thumbWrap">
                              <Thumb film={film} className="kfShelfCard__thumb" />
                              <div className="kfShelfCard__badges">
                                {film.adult && <span className="kfShelfBadge kfShelfBadge--adult">18+</span>}
                                <span className="kfShelfBadge">{langTag}</span>
                              </div>
                              {film.duration && (
                                <span className="kfShelfCard__dur">{film.duration}</span>
                              )}
                              {hasRes && (
                                <span className="resumeBarTrack" aria-hidden="true">
                                  <span className="resumeBarFill" style={{ width: `${pct}%` }} />
                                </span>
                              )}
                            </div>
                            <span className="kfShelfCard__title">{film.title}</span>
                            <span className="kfShelfCard__meta">
                              {film.year} · {film.creator}
                            </span>
                          </button>);
  };

  const renderGridFilm = (film: Film) => {
                      const sInfo = extractSeriesInfo(film);
                      const sGroup = sInfo ? seriesMap.get(sInfo.seriesKey) : undefined;
                      return (
                        <FilmCard
                          key={film.id}
                          film={film}
                          feedback={feedbackMap[film.id]}
                          watched={watchedIds.includes(film.id)}
                          saved={watchlistIds.includes(film.id)}
                          progress={playbackProgress[film.id]}
                          seriesCount={
                            sGroup && sGroup.items.length >= 2 ? sGroup.items.length : undefined
                          }
                          onSelect={(f) => handleSelectFilm(f, false)}
                          onToggleWatched={handleToggleWatched}
                          onToggleWatchlist={handleToggleWatchlist}
                        />);
  };

  const playAdultFromFilms = (req: { kind: 'live'; channel: LiveChannel } | { kind: 'clip'; video: EpornerVideo }) => {
    setFilmWallOpen(false);
    setAdultPlayRequest((prev) => ({ ...req, nonce: (prev?.nonce || 0) + 1 }));
    setActiveTab('live-tv');
    window.history.replaceState(null, '', '#live-tv');
    window.scrollTo({ top: 0 });
  };

  type ShelfEntry = { kind: 'film'; film: Film } | { kind: 'adult'; item: AdultTileItem; slot: number };
  const shelfEntries = (shelfId: string, items: Film[]): ShelfEntry[] => {
    const out: ShelfEntry[] = items.map((film) => ({ kind: 'film', film }));
    if (!sprinkleOn || adultSprinklePool.length === 0 || shelfId === 'adult' || adultMode === 'only') return out;
    const offset = shelfId.split('').reduce((a, c) => a + c.charCodeAt(0), 0) % adultSprinklePool.length;
    const mixed: ShelfEntry[] = [];
    let n = 0;
    let slot = 0;
    items.forEach((film, i) => {
      mixed.push({ kind: 'film', film });
      n++;
      if (n === 4 && i < items.length - 1) {
        mixed.push({ kind: 'adult', item: adultSprinklePool[(offset + slot) % adultSprinklePool.length], slot });
        slot++;
        n = 0;
      }
    });
    return mixed;
  };

  const resetFilmFilters = useCallback(() => {
    setSearch('');
    setGenreFilter('Alle');
    setAudioFilter('all');
    setWatchlistOnly(false);
    setHideWatched(false);
    saveHideWatchedPref(false);
    changeAdultMode('all');
    setSortBy('recommended');
  }, [changeAdultMode]);

  const selectedFilm = useMemo(
    () => (selectedFilmId ? films.find((f) => f.id === selectedFilmId) ?? null : null),
    [films, selectedFilmId]
  );

  const selectedSeriesGroup = useMemo(() => {
    if (!selectedFilm) return null;
    const info = extractSeriesInfo(selectedFilm);
    if (!info) return null;
    const group = seriesMap.get(info.seriesKey);
    return group && group.items.length >= 2 ? group : null;
  }, [selectedFilm, seriesMap]);

  // Build "Als Nächstes" queue starting after selectedFilm in active filteredFilms (or all eligible films)
  const upNextFilms = useMemo(() => {
    if (!selectedFilm) return [];
    const basePool =
      filteredFilms.length > 1
        ? filteredFilms
        : films.filter(
            (f) => selectedFilm.adult || adultMode !== 'off' || !f.adult
          );

    const idx = basePool.findIndex((f) => f.id === selectedFilm.id);
    if (idx === -1) {
      return basePool.filter((f) => f.id !== selectedFilm.id);
    }
    return [...basePool.slice(idx + 1), ...basePool.slice(0, idx)];
  }, [selectedFilm, filteredFilms, films, adultMode]);

  const nextFilm = upNextFilms[0] ?? null;

  const handleNextFilm = useCallback(
    (autoStart = false) => {
      if (!nextFilm) return;
      handleSelectFilm(nextFilm, autoStart);
    },
    [nextFilm, handleSelectFilm]
  );


  const handleAddSource = useCallback(async (src: { name: string; url: string; note?: string }) => {
    const tempId = 'src-' + Date.now().toString(36);
    const optimistic: CustomSource = { id: tempId, name: src.name, url: src.url, note: src.note };
    setSources((prev) => saveLocalSources([optimistic, ...prev]));
    const serverList = await syncAddSource(src);
    if (serverList) {
      setSources(saveLocalSources(serverList));
    }
  }, []);

  const handleRateAdultItem = useCallback((itemId: string, rating: AdultRatingValue | null) => {
    setAdultRatings((prev) => {
      const next = { ...prev };
      if (rating === 'up' || rating === 'down') {
        next[itemId] = rating;
      } else {
        delete next[itemId];
      }
      saveLocalAdultRatings(next);
      syncAdultRating(itemId, rating).then((serverMap) => {
        if (serverMap) {
          saveLocalAdultRatings(serverMap);
          setAdultRatings(serverMap);
        }
      });
      return next;
    });
  }, []);

  const handleToggleFavoriteChannel = useCallback((channelId: string) => {
    setFavoriteChannels((prev) => {
      const exists = prev.includes(channelId);
      const next = exists ? prev.filter((id) => id !== channelId) : [channelId, ...prev];
      saveLocalFavoriteChannels(next);
      syncFavoriteChannelToggle(channelId, !exists).then((serverFavs) => {
        if (serverFavs) {
          saveLocalFavoriteChannels(serverFavs);
          setFavoriteChannels(serverFavs);
        }
      });
      return next;
    });
  }, []);

  const handleSaveProgress = useCallback(
    (mediaId: string, positionSec: number, durationSec: number) => {
      const cleanPos = Math.round(positionSec);
      const cleanDur = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : 0;
      setPlaybackProgress((prev) => {
        const next = { ...prev };
        if (cleanPos < 5 || (cleanDur > 0 && cleanPos / cleanDur >= 0.94)) {
          delete next[mediaId];
        } else {
          next[mediaId] = {
            positionSec: cleanPos,
            durationSec: cleanDur,
            updatedAt: new Date().toISOString(),
          };
        }
        saveLocalPlaybackProgress(next);
        return next;
      });
      syncPlaybackProgress(mediaId, cleanPos, cleanDur);
    },
    []
  );

  const handleClearProgress = useCallback((mediaId: string) => {
    setPlaybackProgress((prev) => {
      if (!prev[mediaId]) return prev;
      const next = { ...prev };
      delete next[mediaId];
      saveLocalPlaybackProgress(next);
      return next;
    });
    clearPlaybackProgress(mediaId);
  }, []);

  const handleRemoveSource = useCallback(async (id: string) => {
    setSources((prev) => saveLocalSources(prev.filter((s) => s.id !== id)));
    const serverList = await syncRemoveSource(id);
    if (serverList) {
      setSources(saveLocalSources(serverList));
    }
  }, []);

  const handleMiniChange = useCallback((owner: Exclude<MiniOwnerTab, null>, active: boolean) => {
    setMiniOwnerTab((prev) => {
      if (active) return owner;
      return prev === owner ? null : prev;
    });
  }, []);

  const handleExpandFromMini = useCallback((owner: Exclude<MiniOwnerTab, null>) => {
    setMiniOwnerTab(null);
    setActiveTab(owner);
    if (owner === 'live-tv') {
      window.history.replaceState(null, '', '#live-tv');
    } else if (owner === 'zappen') {
      window.history.replaceState(null, '', '#zappen');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleSwitchTab = useCallback((tab: TopTab) => {
    setActiveTab(tab);
    if (tab === 'live-tv') {
      if (miniOwnerTab !== 'films') setSelectedFilmId(null);
      window.history.replaceState(null, '', '#live-tv');
    } else if (tab === 'zappen') {
      if (miniOwnerTab !== 'films') setSelectedFilmId(null);
      window.history.replaceState(null, '', '#zappen');
    } else if (tab === 'sources') {
      if (miniOwnerTab !== 'films') setSelectedFilmId(null);
      window.history.replaceState(null, '', '#quellen');
    } else {
      window.history.replaceState(null, '', '#films');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [miniOwnerTab]);

  const handleStartZapping = useCallback(
    (mix: ZapSourceMix = 'all') => {
      setZapInitialMix(mix);
      handleSwitchTab('zappen');
    },
    [handleSwitchTab]
  );

  const ratedCount = Object.keys(feedbackMap).length;


  const continueWatchingFilms = useMemo(() => {
    return films
      .filter((f) => {
        if (f.adult && adultMode === 'off') return false;
        if (!f.adult && adultMode === 'only') return false;
        return isResumableProgress(playbackProgress[f.id]);
      })
      .sort((a, b) => {
        const ua = playbackProgress[a.id]?.updatedAt || '';
        const ub = playbackProgress[b.id]?.updatedAt || '';
        return ub.localeCompare(ua);
      })
      .slice(0, 10);
  }, [films, adultMode, playbackProgress]);

  return (
    <div className="appShell">
      <header className="topHeader">
        <div className="topHeader__inner">
          <button type="button" className="brandBtn" onClick={() => { handleSwitchTab('live-tv'); }}>
            <img src="/icons/favicon.svg?v=2" alt="" className="brandIconImg" width="34" height="34" />
            <span className="brandText">
              KinoFlow
              <span className="brandSub">Live-TV · Filme · Zappen</span>
            </span>
          </button>

          <nav className="topTabSwitcher" aria-label="Bereiche">
            <button
              type="button"
              className={`topTabBtn ${activeTab === 'live-tv' ? 'topTabBtn--active' : ''}`}
              aria-pressed={activeTab === 'live-tv'}
              onClick={() => handleSwitchTab('live-tv')}
            >
              📺 Live-TV
            </button>
            <button
              type="button"
              className={`topTabBtn ${activeTab === 'films' ? 'topTabBtn--active' : ''}`}
              aria-pressed={activeTab === 'films'}
              onClick={() => handleSwitchTab('films')}
            >
              🎬 Filme
            </button>
            <button
              type="button"
              className={`topTabBtn topTabBtn--zap ${activeTab === 'zappen' ? 'topTabBtn--active' : ''}`}
              aria-pressed={activeTab === 'zappen'}
              onClick={() => handleSwitchTab('zappen')}
            >
              ⚡ Zappen
            </button>
            <button
              type="button"
              className={`topTabBtn ${activeTab === 'sources' ? 'topTabBtn--active' : ''}`}
              aria-pressed={activeTab === 'sources'}
              onClick={() => handleSwitchTab('sources')}
            >
              🔗 Quellen
            </button>
          </nav>

          {activeTab === 'films' && !selectedFilm && (
            <div className="searchBox">
              <span className="searchBox__icon" aria-hidden="true">⌕</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Film, Kanal oder Thema suchen…"
                aria-label="Filme durchsuchen"
                className="searchBox__input"
              />
              {search && (
                <button
                  type="button"
                  className="searchBox__clear"
                  onClick={() => setSearch('')}
                  aria-label="Suche leeren"
                >
                  ✕
                </button>
              )}
            </div>
          )}

          <div className="headerActions">
            {(activeTab === 'live-tv' || activeTab === 'films') && (
              <button
                type="button"
                className="headerWallBtn"
                onClick={() => {
                  if (activeTab === 'live-tv') {
                    setLiveWallSignal((n) => n + 1);
                  } else {
                    setFilmWallOpen(true);
                  }
                }}
                aria-label={activeTab === 'live-tv' ? 'Live-Kacheln öffnen' : 'Film-Kacheln öffnen'}
                title={activeTab === 'live-tv' ? 'Live-Sender als Kachel-Wall' : 'Filme als Kachel-Wall'}
              >
                ▦ Kacheln
              </button>
            )}
            {activeTab === 'films' && (
            <button
              type="button"
              className="refreshCatalogBtn"
              onClick={handleRefreshCatalog}
              disabled={refreshing || loading}
              title={
                watchedInCatalogCount > 0
                  ? `Entfernt ${watchedInCatalogCount} als gesehen markierte Filme und lädt sofort neue nach`
                  : 'Entfernt älteste Filme, lädt neue aus dem Vorrat und startet den Nachschub-Scout'
              }
            >
              {refreshing
                ? '⏳ Aktualisiere…'
                : watchedInCatalogCount > 0
                ? `🔄 Neue Filme & Alte raus (${watchedInCatalogCount})`
                : '🔄 Neue Filme & Alte raus'}
            </button>
            )}

            {installPrompt && !isStandalone && (
              <button
                type="button"
                className="pwaHeaderBtn"
                onClick={handleInstallPwa}
                title="Als Handy-App auf dem Homescreen installieren"
              >
                📲 App
              </button>
            )}



            <button
              type="button"
              className="exportBtn"
              onClick={() => exportFeedbackJson(feedbackMap)}
              title="Alle Bewertungen als JSON herunterladen"
            >
              Feedback{ratedCount > 0 ? ` (${ratedCount})` : ''}
            </button>
          </div>
        </div>
      </header>

      <main className="mainContent">
        {refreshToast && (
          <div
            className={`refreshToast refreshToast--${refreshToast.type}`}
            role="status"
          >
            <span>{refreshToast.text}</span>
            <button
              type="button"
              className="refreshToast__close"
              onClick={() => setRefreshToast(null)}
              aria-label="Meldung schließen"
            >
              ✕
            </button>
          </div>
        )}

        {(activeTab === 'live-tv' || miniOwnerTab === 'live-tv') && (
          <LiveTvView
            onStartZapping={handleStartZapping}
            hiddenForMini={activeTab !== 'live-tv'}
            onMiniChange={(active) => handleMiniChange('live-tv', active)}
            onExpandFromMini={() => handleExpandFromMini('live-tv')}
            forceInlineSignal={forceInlineSignal}
            favoriteChannels={favoriteChannels}
            onToggleFavoriteChannel={handleToggleFavoriteChannel}
            adultRatings={adultRatings}
            onRateAdultItem={handleRateAdultItem}
            playbackProgress={playbackProgress}
            onSaveProgress={handleSaveProgress}
            onClearProgress={handleClearProgress}
            openWallSignal={liveWallSignal}
            adultPlayRequest={adultPlayRequest}
          />
        )}

        {(activeTab === 'zappen' || miniOwnerTab === 'zappen') && (
          <ZappingView
            films={films}
            adultMode={adultMode}
            feedbackMap={feedbackMap}
            watchedIds={watchedIds}
            watchlistIds={watchlistIds}
            skippedIds={skippedIds}
            initialMix={zapInitialMix}
            onFeedbackSaved={handleFeedbackSaved}
            onToggleWatchlist={handleToggleWatchlist}
            onToggleWatched={handleToggleWatched}
            onSkipItem={handleSkipItem}
            onResetSkipped={handleResetSkipped}
            onOpenFilmDetail={(film) => {
              setActiveTab('films');
              handleSelectFilm(film, false);
            }}
            hiddenForMini={activeTab !== 'zappen'}
            onMiniChange={(active) => handleMiniChange('zappen', active)}
            onExpandFromMini={() => handleExpandFromMini('zappen')}
            forceInlineSignal={forceInlineSignal}
          />
        )}

        {activeTab === 'sources' && (
          <SourcesView
            sources={sources}
            onAddSource={handleAddSource}
            onRemoveSource={handleRemoveSource}
          />
        )}

        {/* Keep minimized film detail mounted when user switches away from Filme */}
        {activeTab !== 'films' && miniOwnerTab === 'films' && selectedFilm && (
          <FilmDetail
            film={selectedFilm}
            otherFilms={upNextFilms}
            feedbackMap={feedbackMap}
            watchedIds={watchedIds}
            watchlistIds={watchlistIds}
            watched={watchedIds.includes(selectedFilm.id)}
            saved={watchlistIds.includes(selectedFilm.id)}
            autoplay={autoplay}
            autoStartPlayback={autoStartPlayback}
            nextFilm={nextFilm}
            seriesGroup={selectedSeriesGroup}
            notionConfigured={notionConfigured}
            onBack={handleBack}
            onSelectFilm={handleSelectFilm}
            onFeedbackSaved={handleFeedbackSaved}
            onToggleWatched={handleToggleWatched}
            onToggleWatchlist={handleToggleWatchlist}
            onToggleAutoplay={handleToggleAutoplay}
            onNextFilm={handleNextFilm}
            hiddenForMini
            onMiniChange={(active) => handleMiniChange('films', active)}
            onExpandFromMini={() => handleExpandFromMini('films')}
            forceInlineSignal={forceInlineSignal}
            resumeSec={
              isResumableProgress(playbackProgress[selectedFilm.id])
                ? playbackProgress[selectedFilm.id].positionSec
                : 0
            }
            onSaveProgress={handleSaveProgress}
            onClearProgress={handleClearProgress}
          />
        )}

        {activeTab !== 'films' ? null : loading ? (
          <div className="skeletonGrid" aria-label="Filme werden geladen">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div className="skeletonCard" key={idx}>
                <div className="skeletonThumb" />
                <div className="skeletonBody">
                  <div className="skeletonLine wide" />
                  <div className="skeletonLine medium" />
                  <div className="skeletonLine short" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="stateBox">
            <div className="stateBox__icon">⚠️</div>
            <h2>Filme konnten nicht geladen werden</h2>
            <p>{error}</p>
            <button type="button" className="primaryCta" onClick={fetchFilms}>
              Erneut versuchen
            </button>
          </div>
        ) : selectedFilm ? (
          <FilmDetail
            film={selectedFilm}
            otherFilms={upNextFilms}
            feedbackMap={feedbackMap}
            watchedIds={watchedIds}
            watchlistIds={watchlistIds}
            watched={watchedIds.includes(selectedFilm.id)}
            saved={watchlistIds.includes(selectedFilm.id)}
            autoplay={autoplay}
            autoStartPlayback={autoStartPlayback}
            nextFilm={nextFilm}
            seriesGroup={selectedSeriesGroup}
            notionConfigured={notionConfigured}
            onBack={handleBack}
            onSelectFilm={handleSelectFilm}
            onFeedbackSaved={handleFeedbackSaved}
            onToggleWatched={handleToggleWatched}
            onToggleWatchlist={handleToggleWatchlist}
            onToggleAutoplay={handleToggleAutoplay}
            onNextFilm={handleNextFilm}
            onMiniChange={(active) => handleMiniChange('films', active)}
            onExpandFromMini={() => handleExpandFromMini('films')}
            forceInlineSignal={forceInlineSignal}
            resumeSec={
              isResumableProgress(playbackProgress[selectedFilm.id])
                ? playbackProgress[selectedFilm.id].positionSec
                : 0
            }
            onSaveProgress={handleSaveProgress}
            onClearProgress={handleClearProgress}
          />
        ) : (
          <>
            {continueWatchingFilms.length > 0 && (
              <section className="continueStrip" aria-label="Weiterschauen">
                <div className="continueStrip__head">
                  <h2 className="continueStrip__title">▶ Weiterschauen</h2>
                  <span className="continueStrip__count">{continueWatchingFilms.length}</span>
                </div>
                <div className="continueStrip__row">
                  {continueWatchingFilms.map((film) => {
                    const prog = playbackProgress[film.id];
                    const pct = progressPercent(prog);
                    return (
                      <button
                        key={film.id}
                        type="button"
                        className="continueCard"
                        onClick={() => handleSelectFilm(film, true)}
                      >
                        <div className="continueCard__thumbWrap">
                          <img
                            src={film.thumbnail}
                            alt={film.title}
                            className="continueCard__thumb"
                            loading="lazy"
                          />
                          <span className="continueCard__badge">
                            Weiter ab {formatProgressTime(prog.positionSec)}
                          </span>
                          <span className="resumeBarTrack" aria-hidden="true">
                            <span className="resumeBarFill" style={{ width: `${pct}%` }} />
                          </span>
                        </div>
                        <span className="continueCard__title">{film.title}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            <div className="kfFilmTopBar">
              <div className="kfFilmSearch">
                <span className="kfFilmSearch__icon" aria-hidden="true">🔍</span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filme durchsuchen…"
                  aria-label="Filme durchsuchen"
                  className="kfFilmSearch__input"
                />
                {search && (
                  <button
                    type="button"
                    className="kfFilmSearch__clear"
                    onClick={() => setSearch('')}
                    aria-label="Suche leeren"
                  >
                    ✕
                  </button>
                )}
              </div>

              <button
                type="button"
                className={`kfFilmFilterBtn ${activeFilmFilterCount > 0 ? 'kfFilmFilterBtn--active' : ''}`}
                onClick={() => setFilmFilterSheetOpen(true)}
                aria-label="Filme filtern und sortieren"
              >
                🎚 Filter{activeFilmFilterCount > 0 ? ` (${activeFilmFilterCount})` : ''}
              </button>

              <button
                type="button"
                className="kfFilmRefreshBtn"
                onClick={handleRefreshCatalog}
                disabled={refreshing || loading}
                aria-label="Katalog aktualisieren"
                title="Neue Filme laden & alte raus"
              >
                {refreshing ? '⏳' : '🔄'}
              </button>
            </div>

            {!hasActiveFilmFilters ? (
              <div className="kfFilmShelves" aria-label="Film-Kategorien">
                {filmShelves.map((shelf) => (
                  <section key={shelf.id} className="kfShelfSection" aria-label={shelf.title}>
                    <div className="kfShelfSection__head">
                      <h2 className="kfShelfSection__title">{shelf.title}</h2>
                      <span className="kfShelfSection__count">{shelf.items.length}</span>
                    </div>
                    <div className="kfShelfRow">
                      {shelfEntries(shelf.id, shelf.items).map((entry) => entry.kind === 'adult' ? (
                        <AdultMixCard
                          key={shelf.id + '-' + entry.item.key + '-' + entry.slot}
                          item={entry.item}
                          variant="shelf"
                          rating={adultRatings[entry.item.kind === 'live' ? entry.item.key : epornerKey(entry.item.video.id)]}
                          onRate={handleRateAdultItem}
                          onPlayLive={(ch) => playAdultFromFilms({ kind: 'live', channel: ch })}
                          onPlayClip={(v) => playAdultFromFilms({ kind: 'clip', video: v })}
                        />
                      ) : entry.kind === 'film' ? renderShelfFilm(shelf.id, entry.film) : null)}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <>
                <div className="kfActiveFilterBar">
                  <span className="kfActiveFilterBar__count">
                    {filteredFilms.length} {filteredFilms.length === 1 ? 'Treffer' : 'Treffer'}
                    {genreFilter !== 'Alle' ? ` · ${genreFilter}` : ''}
                    {adultMode === 'only' ? ' · 🔞 18+' : ''}
                    {watchlistOnly ? ' · 🔖 Merkliste' : ''}
                  </span>
                  <button
                    type="button"
                    className="kfActiveFilterBar__reset"
                    onClick={resetFilmFilters}
                  >
                    ✕ Zurücksetzen
                  </button>
                </div>

                {filteredFilms.length === 0 ? (
                  <div className="stateBox">
                    <div className="stateBox__icon">🎬</div>
                    <h2>Keine Treffer für diese Filter</h2>
                    <p>
                      {watchlistOnly
                        ? 'Auf deiner Merkliste sind mit den aktuellen Filtern noch keine Titel.'
                        : 'Setze Suche oder Filter zurück, um alle kuratierten Titel zu sehen.'}
                    </p>
                    <button type="button" className="primaryCta" onClick={resetFilmFilters}>
                      Filter zurücksetzen
                    </button>
                  </div>
                ) : (
                  <section className="filmGrid" aria-label="Filmliste">
                    {shelfEntries('grid', filteredFilms).map((entry) => entry.kind === 'adult' ? (
                      <AdultMixCard
                        key={'grid-' + entry.item.key + '-' + entry.slot}
                        item={entry.item}
                        variant="grid"
                        rating={adultRatings[entry.item.kind === 'live' ? entry.item.key : epornerKey(entry.item.video.id)]}
                        onRate={handleRateAdultItem}
                        onPlayLive={(ch) => playAdultFromFilms({ kind: 'live', channel: ch })}
                        onPlayClip={(v) => playAdultFromFilms({ kind: 'clip', video: v })}
                      />
                    ) : entry.kind === 'film' ? renderGridFilm(entry.film) : null)}
                  </section>
                )}
              </>
            )}

            {filmFilterSheetOpen &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  className="kfSheetBackdrop"
                  role="dialog"
                  aria-modal="true"
                  aria-label="Filme filtern und sortieren"
                  onClick={() => setFilmFilterSheetOpen(false)}
                >
                  <div className="kfSheet" onClick={(e) => e.stopPropagation()}>
                    <div className="kfSheet__handle" aria-hidden="true" />
                    <div className="kfSheet__header">
                      <div className="kfSheet__titleWrap">
                        <span className="kfSheet__eyebrow">Filme</span>
                        <h3 className="kfSheet__title">Filter &amp; Sortierung</h3>
                      </div>
                      <button
                        type="button"
                        className="kfSheet__close"
                        onClick={() => setFilmFilterSheetOpen(false)}
                        aria-label="Filter schließen"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="kfSheet__body kfFilterSheetBody">
                      <div className="kfFilterGroup">
                        <span className="kfFilterGroup__label">Genre</span>
                        <div className="kfFilterPills">
                          {genres.map((g) => (
                            <button
                              key={g}
                              type="button"
                              className={`filterPill ${genreFilter === g ? 'filterPill--active' : ''} ${
                                isAdultGenre(g) ? 'filterPill--adult' : ''
                              }`}
                              onClick={() => setGenreFilter(g)}
                            >
                              {isAdultGenre(g) ? `🔞 ${g}` : g}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="kfFilterGroup">
                        <span className="kfFilterGroup__label">Tonspur / Sprache</span>
                        <div className="kfFilterPills">
                          {AUDIO_FILTERS.map((af) => (
                            <button
                              key={af.id}
                              type="button"
                              className={`filterPill ${audioFilter === af.id ? 'filterPill--active' : ''}`}
                              onClick={() => setAudioFilter(af.id)}
                            >
                              {af.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="kfFilterGroup">
                        <span className="kfFilterGroup__label">Auswahl</span>
                        <div className="kfFilterPills">
                          <button
                            type="button"
                            className={`filterPill ${watchlistOnly ? 'filterPill--active' : ''}`}
                            aria-pressed={watchlistOnly}
                            onClick={() => setWatchlistOnly((v) => !v)}
                          >
                            🔖 Merkliste ({watchlistInCatalogCount})
                          </button>
                          <button
                            type="button"
                            className={`filterPill ${hideWatched ? 'filterPill--active' : ''}`}
                            aria-pressed={hideWatched}
                            onClick={handleToggleHideWatched}
                          >
                            {hideWatched ? '✓ ' : ''}Gesehen ausblenden ({watchedInCatalogCount})
                          </button>
                          {adultCount > 0 && (
                            <button
                              type="button"
                              className={`filterPill filterPill--adult ${
                                adultMode === 'only' ? 'filterPill--active' : ''
                              }`}
                              aria-pressed={adultMode === 'only'}
                              onClick={() => changeAdultMode(adultMode === 'only' ? 'all' : 'only')}
                            >
                              🔞 Nur 18+ ({adultCount})
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="kfFilterGroup">
                        <span className="kfFilterGroup__label">Sortierung</span>
                        <div className="kfFilterPills">
                          {SORT_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className={`filterPill ${sortBy === opt.id ? 'filterPill--active' : ''}`}
                              onClick={() => setSortBy(opt.id as SortOption)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="kfFilterSheetActions">
                        <button
                          type="button"
                          className="kfFilterSheetBtn kfFilterSheetBtn--ghost"
                          onClick={resetFilmFilters}
                        >
                          Zurücksetzen
                        </button>
                        <button
                          type="button"
                          className="kfFilterSheetBtn kfFilterSheetBtn--primary"
                          onClick={() => setFilmFilterSheetOpen(false)}
                        >
                          Fertig ({filteredFilms.length})
                        </button>
                      </div>
                    </div>
                  </div>
                </div>,
                document.body
              )}
          </>
        )}
      </main>

      {/* Native iOS Bottom Tab Bar (Mobile) */}
      <nav className="iosTabBar" aria-label="Hauptnavigation">
        <button
          type="button"
          className={`iosTabBar__item ${activeTab === 'live-tv' ? 'iosTabBar__item--active' : ''}`}
          onClick={() => handleSwitchTab('live-tv')}
          aria-current={activeTab === 'live-tv' ? 'page' : undefined}
        >
          <span className="iosTabBar__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2.5" y="6.5" width="19" height="13" rx="3" />
              <path d="M8.5 3.5 12 6.5l3.5-3" />
              <circle cx="17.5" cy="11" r="1" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <span className="iosTabBar__label">Live-TV</span>
        </button>

        <button
          type="button"
          className={`iosTabBar__item ${activeTab === 'films' ? 'iosTabBar__item--active' : ''}`}
          onClick={() => handleSwitchTab('films')}
          aria-current={activeTab === 'films' ? 'page' : undefined}
        >
          <span className="iosTabBar__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2.5" y="4" width="19" height="16" rx="3" />
              <path d="M7 4v16M17 4v16M2.5 9h4.5M17 9h4.5M2.5 15h4.5M17 15h4.5" />
            </svg>
          </span>
          <span className="iosTabBar__label">Filme</span>
        </button>

        <button
          type="button"
          className={`iosTabBar__item ${activeTab === 'zappen' ? 'iosTabBar__item--active' : ''}`}
          onClick={() => handleSwitchTab('zappen')}
          aria-current={activeTab === 'zappen' ? 'page' : undefined}
        >
          <span className="iosTabBar__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
          </span>
          <span className="iosTabBar__label">Zappen</span>
        </button>

        <button
          type="button"
          className={`iosTabBar__item ${activeTab === 'sources' ? 'iosTabBar__item--active' : ''}`}
          onClick={() => handleSwitchTab('sources')}
          aria-current={activeTab === 'sources' ? 'page' : undefined}
        >
          <span className="iosTabBar__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
          </span>
          <span className="iosTabBar__label">Quellen</span>
        </button>
      </nav>

      {filmWallOpen && (
        <FilmWallOverlay
          films={films}
          initialFilter={
            adultMode === 'only'
              ? 'ADULT'
              : audioFilter === 'ES'
              ? 'ES'
              : audioFilter === 'DE'
              ? 'DE'
              : 'ALL'
          }
          onSelectFilm={(film) => handleSelectFilm(film, true)}
          onClose={() => setFilmWallOpen(false)}
          adultRatings={adultRatings}
          onRateItem={handleRateAdultItem}
          onPlayAdultLive={(ch) => playAdultFromFilms({ kind: 'live', channel: ch })}
          onPlayAdultClip={(v) => playAdultFromFilms({ kind: 'clip', video: v })}
        />
      )}
    </div>
  );
}
