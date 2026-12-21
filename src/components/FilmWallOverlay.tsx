import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Film } from '../model/film';
import Thumb from './Thumb';

export type FilmWallFilter = 'ALL' | 'ADULT' | 'ES' | 'DE';

interface FilmWallOverlayProps {
  films: Film[];
  initialFilter?: FilmWallFilter;
  onSelectFilm: (film: Film) => void;
  onClose: () => void;
}

export default function FilmWallOverlay({
  films,
  initialFilter = 'ALL',
  onSelectFilm,
  onClose,
}: FilmWallOverlayProps) {
  const [filter, setFilter] = useState<FilmWallFilter>(initialFilter);
  const [page, setPage] = useState(0);

  const counts = useMemo(
    () => ({
      ALL: films.length,
      ADULT: films.filter((f) => f.adult).length,
      ES: films.filter((f) => f.audioTracks.includes('ES') || f.language.toLowerCase().includes('span')).length,
      DE: films.filter((f) => f.audioTracks.includes('DE') || f.language.toLowerCase().includes('deut')).length,
    }),
    [films]
  );

  const filteredPool = useMemo(() => {
    if (filter === 'ADULT') return films.filter((f) => f.adult);
    if (filter === 'ES') {
      return films.filter(
        (f) => f.audioTracks.includes('ES') || f.language.toLowerCase().includes('span')
      );
    }
    if (filter === 'DE') {
      return films.filter(
        (f) => f.audioTracks.includes('DE') || f.language.toLowerCase().includes('deut')
      );
    }
    return films;
  }, [films, filter]);

  const pageSize = 12;
  const totalPages = Math.max(1, Math.ceil(filteredPool.length / pageSize));
  const safePage = page % totalPages;
  const startIdx = safePage * pageSize;
  const visibleFilms = filteredPool.slice(startIdx, startIdx + pageSize);

  const handleSetFilter = (next: FilmWallFilter) => {
    setFilter(next);
    setPage(0);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const subtitle =
    filteredPool.length === 0
      ? 'Keine Titel in dieser Auswahl'
      : `Titel ${startIdx + 1}–${startIdx + visibleFilms.length} von ${filteredPool.length}`;

  const overlay = (
    <div
      className="kfWallOverlay"
      role="dialog"
      aria-modal="true"
      aria-label="12er-Film-Wall"
      onClick={onClose}
    >
      <div className="kfWallSheet" onClick={(e) => e.stopPropagation()}>
        <header className="kfWallHeader">
          <div className="kfWallHeader__titleWrap">
            <h2 className="kfWallHeader__title">🎬 12er-Film-Wall</h2>
            <span className="kfWallHeader__sub">{subtitle}</span>
          </div>
          <div className="kfWallHeader__actions">
            {totalPages > 1 && (
              <button
                type="button"
                className="kfWallBtn kfWallBtn--next"
                onClick={() => setPage((p) => (p + 1) % totalPages)}
              >
                ↻ Andere 12
              </button>
            )}
            <button
              type="button"
              className="kfWallBtn kfWallBtn--close"
              onClick={onClose}
              aria-label="12er-Film-Wall schließen"
            >
              ✕ Schließen
            </button>
          </div>
        </header>

        <div className="kfWallFilterRow" role="group" aria-label="Film-Wall filtern">
          <button
            type="button"
            className={`kfWallFilterPill ${filter === 'ALL' ? 'kfWallFilterPill--active' : ''}`}
            onClick={() => handleSetFilter('ALL')}
          >
            Alle ({counts.ALL})
          </button>
          {counts.ADULT > 0 && (
            <button
              type="button"
              className={`kfWallFilterPill kfWallFilterPill--adult ${
                filter === 'ADULT' ? 'kfWallFilterPill--active' : ''
              }`}
              onClick={() => handleSetFilter('ADULT')}
            >
              🔞 18+ ({counts.ADULT})
            </button>
          )}
          <button
            type="button"
            className={`kfWallFilterPill ${filter === 'ES' ? 'kfWallFilterPill--active' : ''}`}
            onClick={() => handleSetFilter('ES')}
          >
            🇪🇸 ES ({counts.ES})
          </button>
          <button
            type="button"
            className={`kfWallFilterPill ${filter === 'DE' ? 'kfWallFilterPill--active' : ''}`}
            onClick={() => handleSetFilter('DE')}
          >
            🇩🇪 DE ({counts.DE})
          </button>
        </div>

        {visibleFilms.length === 0 ? (
          <div className="kfWallEmpty">Keine Filme für diesen Filter gefunden.</div>
        ) : (
          <div className="kfWallGrid">
            {visibleFilms.map((film) => {
              const langBadge =
                film.audioTracks.length > 0
                  ? film.audioTracks.slice(0, 2).join('·')
                  : film.language.slice(0, 2).toUpperCase();
              return (
                <button
                  key={film.id}
                  type="button"
                  className="kfWallTile kfFilmTile"
                  onClick={() => {
                    onSelectFilm(film);
                    onClose();
                  }}
                  aria-label={`${film.title} abspielen`}
                >
                  <Thumb film={film} className="kfFilmTile__img" />

                  <div className="kfFilmTile__topLeft">
                    {film.adult && <span className="kfFilmTile__badge kfFilmTile__badge--adult">18+</span>}
                    <span className="kfFilmTile__badge">{langBadge}</span>
                  </div>

                  {film.duration && (
                    <span className="kfFilmTile__dur">{film.duration}</span>
                  )}

                  <div className="kfWallTile__footer">
                    <span className="kfWallTile__name">{film.title}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <footer className="kfWallFooter">
          12 Titel im Überblick · Tipp auf Kachel = sofort starten
        </footer>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
}
