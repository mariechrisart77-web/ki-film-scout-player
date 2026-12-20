import { useState, useEffect, useMemo, useCallback } from 'react';
import './App.css';
import type { FeedbackEntry, Film, PinScope, SortOption } from './model/film';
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

type TopTab = 'films' | 'zappen' | 'live-tv';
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

  const handleSwitchTab = useCallback((tab: TopTab) => {
    setActiveTab(tab);
    if (tab === 'live-tv') {
      setSelectedFilmId(null);
      window.history.replaceState(null, '', '#live-tv');
    } else if (tab === 'zappen') {
      setSelectedFilmId(null);
      window.history.replaceState(null, '', '#zappen');
    } else {
      if (window.location.hash === '#live-tv' || window.location.hash === '#zappen') {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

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

  return (
    <div className="appShell">
      <header className="topHeader">
        <div className="topHeader__inner">
          <button type="button" className="brandBtn" onClick={() => { setActiveTab('films'); handleBack(); }}>
            <span className="brandMark" aria-hidden="true">▶</span>
            <span className="brandText">
              KI-Film-Scout
              <span className="brandSub">Kuratierte KI-Filme &amp; Serien</span>
            </span>
          </button>

          <nav className="topTabSwitcher" aria-label="Bereiche">
            <button
              type="button"
              className={`topTabBtn ${activeTab === 'films' ? 'topTabBtn--active' : ''}`}
              aria-pressed={activeTab === 'films'}
              onClick={() => handleSwitchTab('films')}
            >
              🎬 KI-Filme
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
              📺 Live-TV &amp; DMAX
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

        {activeTab === 'live-tv' ? (
          <LiveTvView onStartZapping={handleStartZapping} />
        ) : activeTab === 'zappen' ? (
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
          />
        ) : loading ? (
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
          />
        ) : (
          <>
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
