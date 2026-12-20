import { useState, useEffect, useMemo, useCallback } from 'react';
import './App.css';
import './kinoflow.css';
import type { CustomSource, FeedbackEntry, Film, PinScope, PlaybackProgressEntry, SortOption } from './model/film';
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
  loadPinSessionToken,
  savePinSessionToken,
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
import FilmDetail from './components/FilmDetail';
import PinModal from './components/PinModal';
import LiveTvView from './components/LiveTvView';
import ZappingView, { type ZapSourceMix } from './components/ZappingView';
import SourcesView from './components/SourcesView';

type TopTab = 'films' | 'zappen' | 'live-tv' | 'sources';
type MiniOwnerTab = 'films' | 'zappen' | 'live-tv' | null;
type AudioFilter = 'all' | 'DE' | 'ES' | 'EN_ONLY';
type AdultMode = 'off' | 'all' | 'only';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const ADULT_MODES: { id: AdultMode; label: string }[] = [
  { id: 'off', label: 'Aus' },
  { id: 'all', label: 'Alle inkl. 18+' },
  { id: 'only', label: 'Nur 18+' },
];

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
  if (window.location.hash === '#live-tv') return 'live-tv';
  if (window.location.hash === '#zappen') return 'zappen';
  if (window.location.hash === '#quellen') return 'sources';
  return 'films';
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
  const [adultMode, setAdultMode] = useState<AdultMode>('off');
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
  const [playbackProgress, setPlaybackProgress] = useState<Record<string, PlaybackProgressEntry>>(() => loadLocalPlaybackProgress());
  const [miniOwnerTab, setMiniOwnerTab] = useState<MiniOwnerTab>(null);
  const [forceInlineSignal, setForceInlineSignal] = useState(0); void setForceInlineSignal;
  const [zapInitialMix, setZapInitialMix] = useState<ZapSourceMix>('all');
  const [notionConfigured, setNotionConfigured] = useState(false);

  // PIN state
  const [pinConfigured, setPinConfigured] = useState(false);
  const [pinScope, setPinScope] = useState<PinScope>('off');
  const [pinUnlocked, setPinUnlocked] = useState<boolean>(() => Boolean(loadPinSessionToken()));
  const [pinSettingsOpen, setPinSettingsOpen] = useState(false);
  const [pendingAdultMode, setPendingAdultMode] = useState<AdultMode | null>(null);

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
      setPinConfigured(serverState.pinConfigured);
      setPinScope(serverState.pinScope);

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
    const pool = films.filter((f) => {
      if (adultMode === 'off') return !f.adult;
      if (adultMode === 'only') return Boolean(f.adult);
      return true;
    });
    const sfwGenres = Array.from(
      new Set(pool.map((f) => f.genre).filter((g) => g && !isAdultGenre(g)))
    );
    const adultGenres =
      adultMode === 'off'
        ? []
        : Array.from(new Set(films.filter((f) => f.adult).map((f) => f.genre).filter(Boolean)));
    if (adultMode === 'only') return ['Alle', ...adultGenres];
    return ['Alle', ...sfwGenres, ...adultGenres];
  }, [films, adultMode]);

  const applyAdultMode = useCallback((mode: AdultMode) => {
    setAdultMode(mode);
    setGenreFilter((g) => {
      if (mode === 'off' && isAdultGenre(g)) return 'Alle';
      if (mode === 'only' && g !== 'Alle' && !isAdultGenre(g)) return 'Alle';
      return g;
    });
  }, []);

  const changeAdultMode = useCallback(
    (mode: AdultMode) => {
      if (mode !== 'off' && pinConfigured && pinScope === 'adult' && !pinUnlocked) {
        setPendingAdultMode(mode);
        return;
      }
      applyAdultMode(mode);
    },
    [pinConfigured, pinScope, pinUnlocked, applyAdultMode]
  );

  const adultCount = useMemo(() => films.filter((f) => f.adult).length, [films]);

  const filteredFilms = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = films.filter((film) => {
      if (adultMode === 'off' && film.adult) return false;
      if (adultMode === 'only' && !film.adult) return false;
      if (genreFilter !== 'Alle' && film.genre !== genreFilter) return false;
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
      if (
        window.location.hash === '#live-tv' ||
        window.location.hash === '#zappen' ||
        window.location.hash === '#quellen'
      ) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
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
  const fullPlayerLocked = pinConfigured && pinScope === 'all' && !pinUnlocked;

  if (fullPlayerLocked) {
    return (
      <div className="appShell">
        <PinModal
          mode="fullblock"
          pinConfigured={pinConfigured}
          pinScope={pinScope}
          onConfigured={({ pinConfigured: nextCfg, pinScope: nextScope, token }) => {
            setPinConfigured(nextCfg);
            setPinScope(nextScope);
            if (token) {
              savePinSessionToken(token);
              setPinUnlocked(true);
            }
          }}
          onUnlocked={(token) => {
            savePinSessionToken(token);
            setPinUnlocked(true);
          }}
        />
      </div>
    );
  }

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
          <button type="button" className="brandBtn" onClick={() => { setActiveTab('films'); if (miniOwnerTab !== 'films') handleBack(); }}>
            <img src="/icons/favicon.svg?v=2" alt="" className="brandIconImg" width="34" height="34" />
            <span className="brandText">
              KinoFlow
              <span className="brandSub">Filme · Zappen · Live-TV</span>
            </span>
          </button>

          <nav className="topTabSwitcher" aria-label="Bereiche">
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
              className={`topTabBtn ${activeTab === 'live-tv' ? 'topTabBtn--active' : ''}`}
              aria-pressed={activeTab === 'live-tv'}
              onClick={() => handleSwitchTab('live-tv')}
            >
              📺 Live-TV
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
              className={`adultHeaderBtn ${adultMode !== 'off' ? 'adultHeaderBtn--active' : ''}`}
              onClick={() => changeAdultMode(adultMode === 'off' ? 'all' : 'off')}
              title={adultMode === 'off' ? '18+-Bereich einblenden' : '18+-Bereich ausblenden'}
            >
              🔞{adultMode !== 'off' ? ' An' : ''}
            </button>

            <button
              type="button"
              className={`pinHeaderBtn ${pinConfigured ? 'pinHeaderBtn--active' : ''}`}
              onClick={() => setPinSettingsOpen(true)}
              title="PIN-Schutz & Handy-App (PWA)"
            >
              🔒 PIN{pinConfigured ? (pinScope === 'all' ? ' · Voll' : ' · 18+') : ''}
            </button>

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
            playbackProgress={playbackProgress}
            onSaveProgress={handleSaveProgress}
            onClearProgress={handleClearProgress}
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

            <section className="filterBar" aria-label="Filter und Sortierung">
              <div className="filterRow">
                <div className="filterPills">
                  {genres.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={`filterPill ${genreFilter === g ? 'filterPill--active' : ''} ${
                        isAdultGenre(g) ? 'filterPill--adult' : ''
                      }`}
                      onClick={() => setGenreFilter(g)}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="filterRow filterRow--secondary">
                <div className="filterPills">
                  {AUDIO_FILTERS.map((af) => (
                    <button
                      key={af.id}
                      type="button"
                      className={`filterPill filterPill--subtle ${
                        audioFilter === af.id ? 'filterPill--active' : ''
                      }`}
                      onClick={() => setAudioFilter(af.id)}
                    >
                      {af.label}
                    </button>
                  ))}

                  <button
                    type="button"
                    className={`filterPill filterPill--bookmark ${
                      watchlistOnly ? 'filterPill--bookmarkActive' : ''
                    }`}
                    aria-pressed={watchlistOnly}
                    onClick={() => setWatchlistOnly((v) => !v)}
                  >
                    🔖 Merkliste ({watchlistInCatalogCount})
                  </button>

                  <button
                    type="button"
                    className={`filterPill filterPill--hideWatched ${
                      hideWatched ? 'filterPill--hideWatchedActive' : ''
                    }`}
                    aria-pressed={hideWatched}
                    onClick={handleToggleHideWatched}
                  >
                    {hideWatched ? '✓ ' : ''}Gesehen ausblenden ({watchedInCatalogCount})
                  </button>
                </div>

                <div className="filterRightControls">
                  <select
                    className="sortSelect"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortOption)}
                    aria-label="Filme sortieren"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {adultCount > 0 && (
                    <div className="adultSwitch" role="group" aria-label="18+-Inhalte">
                      <span className="adultSwitch__label">18+</span>
                      {ADULT_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`adultSwitch__btn ${
                            adultMode === m.id ? 'adultSwitch__btn--active' : ''
                          }`}
                          onClick={() => changeAdultMode(m.id)}
                        >
                          {m.label}
                          {m.id === 'only' ? ` (${adultCount})` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>

            <div className="resultsHeader">
              <span className="resultsCount">
                {filteredFilms.length} {filteredFilms.length === 1 ? 'Titel' : 'Titel'}
                {watchlistOnly ? ' auf deiner Merkliste' : ''}
                {hideWatched ? ' (gesehene ausgeblendet)' : ''}
              </span>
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
                <button
                  type="button"
                  className="primaryCta"
                  onClick={() => {
                    setSearch('');
                    setGenreFilter('Alle');
                    setAudioFilter('all');
                    setWatchlistOnly(false);
                    setHideWatched(false);
                    saveHideWatchedPref(false);
                  }}
                >
                  Filter zurücksetzen
                </button>
              </div>
            ) : (
              <section className="filmGrid" aria-label="Filmliste">
                {filteredFilms.map((film) => {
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
                      seriesCount={sGroup && sGroup.items.length >= 2 ? sGroup.items.length : undefined}
                      onSelect={(f) => handleSelectFilm(f, false)}
                      onToggleWatched={handleToggleWatched}
                      onToggleWatchlist={handleToggleWatchlist}
                    />
                  );
                })}
              </section>
            )}
          </>
        )}
      </main>

      {/* Native iOS Bottom Tab Bar (Mobile) */}
      <nav className="iosTabBar" aria-label="Hauptnavigation">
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

      {pinSettingsOpen && (
        <PinModal
          mode="settings"
          pinConfigured={pinConfigured}
          pinScope={pinScope}
          canInstallPwa={Boolean(installPrompt)}
          isStandalone={isStandalone}
          onInstallPwa={handleInstallPwa}
          onClose={() => setPinSettingsOpen(false)}
          onConfigured={({ pinConfigured: nextCfg, pinScope: nextScope, token }) => {
            setPinConfigured(nextCfg);
            setPinScope(nextScope);
            if (token) {
              savePinSessionToken(token);
              setPinUnlocked(true);
            }
            if (nextScope === 'off') {
              setPinUnlocked(true);
            }
          }}
          onUnlocked={(token) => {
            savePinSessionToken(token);
            setPinUnlocked(true);
          }}
        />
      )}

      {pendingAdultMode && (
        <PinModal
          mode="unlock"
          pinConfigured={pinConfigured}
          pinScope={pinScope}
          unlockReason="Gib deine PIN ein, um den 18+-Bereich für diese Sitzung freizuschalten."
          onClose={() => setPendingAdultMode(null)}
          onConfigured={() => {}}
          onUnlocked={(token) => {
            savePinSessionToken(token);
            setPinUnlocked(true);
            applyAdultMode(pendingAdultMode);
            setPendingAdultMode(null);
          }}
        />
      )}
    </div>
  );
}
