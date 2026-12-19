import { useState, useEffect, useMemo, useCallback } from 'react';
import './App.css';
import type { FeedbackEntry, Film } from './model/film';
import {
  loadLocalFeedback,
  saveLocalFeedbackEntry,
  exportFeedbackJson,
} from './lib/feedbackStore';
import { loadWatchedIds, saveWatchedIds } from './lib/watchedStore';
import FilmCard from './components/FilmCard';
import FilmDetail from './components/FilmDetail';

type AudioFilter = 'all' | 'DE' | 'ES' | 'EN_ONLY';
type AdultMode = 'off' | 'all' | 'only';

const ADULT_MODES: { id: AdultMode; label: string }[] = [
  { id: 'off', label: 'Aus' },
  { id: 'all', label: 'Alle inkl. 18+' },
  { id: 'only', label: 'Nur 18+' },
];

const isAdultGenre = (g: string) => g.startsWith('18+');

const AUDIO_FILTERS: { id: AudioFilter; label: string }[] = [
  { id: 'all', label: 'Alle Tonspuren' },
  { id: 'DE', label: 'DE-Tonspur' },
  { id: 'ES', label: 'ES-Tonspur' },
  { id: 'EN_ONLY', label: 'Nur Englisch' },
];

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
  // 18+ ist standardmäßig AUS.
  const [adultMode, setAdultMode] = useState<AdultMode>('off');
  const [selectedFilmId, setSelectedFilmId] = useState<string | null>(() => readFilmIdFromHash());
  const [feedbackMap, setFeedbackMap] = useState<Record<string, FeedbackEntry>>(() =>
    loadLocalFeedback()
  );
  const [watchedIds, setWatchedIds] = useState<string[]>(() => loadWatchedIds());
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

  useEffect(() => {
    fetchFilms();
  }, [fetchFilms]);

  useEffect(() => {
    const onHashChange = () => setSelectedFilmId(readFilmIdFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handleSelectFilm = useCallback((film: Film) => {
    setSelectedFilmId(film.id);
    window.location.hash = `film=${encodeURIComponent(film.id)}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleBack = useCallback(() => {
    setSelectedFilmId(null);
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
      return saveWatchedIds(next);
    });
  }, []);

  const watchedInCatalogCount = useMemo(
    () => films.filter((f) => watchedIds.includes(f.id)).length,
    [films, watchedIds]
  );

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

      // Entfernte Filme aus watchedIds bereinigen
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

  const changeAdultMode = useCallback((mode: AdultMode) => {
    setAdultMode(mode);
    setGenreFilter((g) => {
      if (mode === 'off' && isAdultGenre(g)) return 'Alle';
      if (mode === 'only' && g !== 'Alle' && !isAdultGenre(g)) return 'Alle';
      return g;
    });
  }, []);

  const adultCount = useMemo(() => films.filter((f) => f.adult).length, [films]);

  const filteredFilms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return films.filter((film) => {
      if (adultMode === 'off' && film.adult) return false;
      if (adultMode === 'only' && !film.adult) return false;
      if (genreFilter !== 'Alle' && film.genre !== genreFilter) return false;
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
  }, [films, genreFilter, audioFilter, search, adultMode]);

  const selectedFilm = useMemo(
    () => (selectedFilmId ? films.find((f) => f.id === selectedFilmId) ?? null : null),
    [films, selectedFilmId]
  );

  const otherFilms = useMemo(
    () =>
      selectedFilm
        ? films.filter(
            (f) =>
              f.id !== selectedFilm.id &&
              (selectedFilm.adult || adultMode !== 'off' || !f.adult)
          )
        : [],
    [films, selectedFilm, adultMode]
  );

  const ratedCount = Object.keys(feedbackMap).length;

  return (
    <div className="appShell">
      <header className="topHeader">
        <div className="topHeader__inner">
          <button type="button" className="brandBtn" onClick={handleBack}>
            <span className="brandMark" aria-hidden="true">▶</span>
            <span className="brandText">
              KI-Film-Scout
              <span className="brandSub">Kuratierte KI-Filme &amp; Serien</span>
            </span>
          </button>

          {!selectedFilm && (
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
            <button
              type="button"
              className="exportBtn"
              onClick={() => exportFeedbackJson(feedbackMap)}
              title="Alle Bewertungen als JSON herunterladen"
            >
              Feedback (JSON){ratedCount > 0 ? ` (${ratedCount})` : ''}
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

        {loading ? (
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
            otherFilms={otherFilms}
            existingFeedback={feedbackMap[selectedFilm.id]}
            feedbackMap={feedbackMap}
            watched={watchedIds.includes(selectedFilm.id)}
            onToggleWatched={handleToggleWatched}
            onBack={handleBack}
            onSelectFilm={handleSelectFilm}
            onFeedbackSaved={handleFeedbackSaved}
          />
        ) : (
          <>
            <section className="filterBar" aria-label="Filter">
              <div className="chipRow" role="group" aria-label="Genre filtern">
                {genres.map((genre) => (
                  <button
                    key={genre}
                    type="button"
                    className={`filterChip ${genreFilter === genre ? 'filterChip--active' : ''}`}
                    onClick={() => setGenreFilter(genre)}
                  >
                    {genre}
                  </button>
                ))}
              </div>

              {adultCount > 0 && (
                <div className="chipRow adultRow" role="group" aria-label="18+-Inhalte">
                  <span className="adultRow__label">🔞 18+</span>
                  {ADULT_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={adultMode === m.id}
                      className={`filterChip filterChip--adult ${
                        adultMode === m.id ? 'filterChip--activeAdult' : ''
                      }`}
                      onClick={() => changeAdultMode(m.id)}
                    >
                      {m.label}
                      {m.id === 'only' ? ` (${adultCount})` : ''}
                    </button>
                  ))}
                </div>
              )}

              <div className="chipRow" role="group" aria-label="Tonspur filtern">
                {AUDIO_FILTERS.map((af) => (
                  <button
                    key={af.id}
                    type="button"
                    className={`filterChip filterChip--audio ${
                      audioFilter === af.id ? 'filterChip--activeAudio' : ''
                    }`}
                    onClick={() => setAudioFilter(af.id)}
                  >
                    {af.label}
                  </button>
                ))}
              </div>
            </section>

            <div className="resultsMeta">
              <span>
                {filteredFilms.length} {filteredFilms.length === 1 ? 'Film' : 'Filme'}
                {genreFilter !== 'Alle' ? ` · ${genreFilter}` : ''}
                {watchedInCatalogCount > 0 ? ` · ${watchedInCatalogCount} gesehen` : ''}
              </span>
              {(genreFilter !== 'Alle' || audioFilter !== 'all' || search || adultMode !== 'off') && (
                <button
                  type="button"
                  className="resetFiltersBtn"
                  onClick={() => {
                    setGenreFilter('Alle');
                    setAudioFilter('all');
                    setSearch('');
                    setAdultMode('off');
                  }}
                >
                  Filter zurücksetzen
                </button>
              )}
            </div>

            {filteredFilms.length === 0 ? (
              <div className="stateBox">
                <div className="stateBox__icon">🎬</div>
                <h2>Keine Filme für diesen Filter</h2>
                <p>Probier eine andere Tonspur oder setz die Filter kurz zurück.</p>
                <button
                  type="button"
                  className="primaryCta"
                  onClick={() => {
                    setGenreFilter('Alle');
                    setAudioFilter('all');
                    setSearch('');
                  }}
                >
                  Alle Filme zeigen
                </button>
              </div>
            ) : (
              <section className="filmGrid" aria-label="Film-Auswahl">
                {filteredFilms.map((film) => (
                  <FilmCard
                    key={film.id}
                    film={film}
                    feedback={feedbackMap[film.id]}
                    watched={watchedIds.includes(film.id)}
                    onToggleWatched={handleToggleWatched}
                    onSelect={handleSelectFilm}
                  />
                ))}
              </section>
            )}
          </>
        )}
      </main>

      <footer className="appFooter">
        <span>KI-Film-Scout · {films.filter((f) => !f.adult).length} kuratierte Top-Titel{adultMode !== 'off' ? ` + ${adultCount} Titel 18+` : ''}</span>
        <button
          type="button"
          className="footerExportLink"
          onClick={() => exportFeedbackJson(feedbackMap)}
        >
          Feedback exportieren (JSON)
        </button>
      </footer>
    </div>
  );
}
