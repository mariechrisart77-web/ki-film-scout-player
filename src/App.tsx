import { useState, useEffect, useMemo, useCallback } from 'react';
import './App.css';
import type { FeedbackEntry, Film } from './model/film';
import {
  loadLocalFeedback,
  saveLocalFeedbackEntry,
  exportFeedbackJson,
} from './lib/feedbackStore';
import FilmCard from './components/FilmCard';
import FilmDetail from './components/FilmDetail';

type AudioFilter = 'all' | 'DE' | 'ES' | 'EN_ONLY';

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

export default function App() {
  const [films, setFilms] = useState<Film[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [genreFilter, setGenreFilter] = useState<string>('Alle');
  const [audioFilter, setAudioFilter] = useState<AudioFilter>('all');
  const [selectedFilmId, setSelectedFilmId] = useState<string | null>(() => readFilmIdFromHash());
  const [feedbackMap, setFeedbackMap] = useState<Record<string, FeedbackEntry>>(() =>
    loadLocalFeedback()
  );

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

  const genres = useMemo(() => {
    const base = ['Sci-Fi', 'Dystopie', 'Satire'];
    const dynamic = films.map((f) => f.genre).filter((g) => g && !base.includes(g));
    return ['Alle', ...base, ...Array.from(new Set(dynamic))];
  }, [films]);

  const filteredFilms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return films.filter((film) => {
      if (genreFilter !== 'Alle' && film.genre !== genreFilter) return false;
      if (audioFilter === 'DE' && !film.audioTracks.includes('DE')) return false;
      if (audioFilter === 'ES' && !film.audioTracks.includes('ES')) return false;
      if (
        audioFilter === 'EN_ONLY' &&
        (film.audioTracks.includes('DE') || film.audioTracks.includes('ES'))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        film.title.toLowerCase().includes(q) ||
        film.creator.toLowerCase().includes(q) ||
        film.genre.toLowerCase().includes(q) ||
        film.summary.toLowerCase().includes(q)
      );
    });
  }, [films, genreFilter, audioFilter, search]);

  const selectedFilm = useMemo(
    () => (selectedFilmId ? films.find((f) => f.id === selectedFilmId) ?? null : null),
    [films, selectedFilmId]
  );

  const otherFilms = useMemo(
    () => (selectedFilm ? films.filter((f) => f.id !== selectedFilm.id) : []),
    [films, selectedFilm]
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
              className="exportBtn"
              onClick={() => exportFeedbackJson(feedbackMap)}
              title="Alle Bewertungen als JSON herunterladen"
            >
              Feedback exportieren (JSON){ratedCount > 0 ? ` (${ratedCount})` : ''}
            </button>
          </div>
        </div>
      </header>

      <main className="mainContent">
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
              </span>
              {(genreFilter !== 'Alle' || audioFilter !== 'all' || search) && (
                <button
                  type="button"
                  className="resetFiltersBtn"
                  onClick={() => {
                    setGenreFilter('Alle');
                    setAudioFilter('all');
                    setSearch('');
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
                    onSelect={handleSelectFilm}
                  />
                ))}
              </section>
            )}
          </>
        )}
      </main>

      <footer className="appFooter">
        <span>KI-Film-Scout · {films.length} kuratierte Top-Titel</span>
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
