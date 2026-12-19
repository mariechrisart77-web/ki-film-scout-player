import type { FeedbackEntry, Film } from '../model/film';
import { platformName } from '../model/film';
import Thumb from './Thumb';

interface FilmCardProps {
  film: Film;
  feedback?: FeedbackEntry;
  watched: boolean;
  onToggleWatched: (filmId: string) => void;
  onSelect: (film: Film) => void;
}

function ratingBadgeClass(rating: FeedbackEntry['rating']): string {
  if (rating === '🔥 Wie Planet 9') return 'ratingBadge ratingBadge--fire';
  if (rating === '👍 Gefällt mir') return 'ratingBadge ratingBadge--like';
  return 'ratingBadge ratingBadge--dislike';
}

export default function FilmCard({
  film,
  feedback,
  watched,
  onToggleWatched,
  onSelect,
}: FilmCardProps) {
  const dubbedTracks = film.audioTracks.filter((t) => t === 'DE' || t === 'ES');

  return (
    <article
      className={`filmCard ${watched ? 'filmCard--watched' : ''}`}
      onClick={() => onSelect(film)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(film);
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`${film.title} von ${film.creator} ansehen`}
    >
      <div className="filmCard__thumbWrap">
        <Thumb film={film} className="filmCard__thumb" />

        <div className="filmCard__topBadges">
          {watched && (
            <span className="watchedBadge" title="Als gesehen markiert">
              ✓ Gesehen
            </span>
          )}
          {dubbedTracks.length > 0 && (
            <span className="audioBadge" title="YouTube-Tonspuren verfügbar">
              {dubbedTracks.join(' · ')} Tonspur
            </span>
          )}
          {film.adult && (
            <span className="adultBadge" title="Nur für Erwachsene">
              18+
            </span>
          )}
          {!film.embeddable && (
            <span className="externalBadge" title={`Direkt auf ${platformName(film.platform)} abspielbar`}>
              {platformName(film.platform)} ↗
            </span>
          )}
        </div>

        <span className="durationBadge">{film.duration}</span>

        <div className="filmCard__playOverlay" aria-hidden="true">
          <span className="filmCard__playIcon">▶</span>
        </div>
      </div>

      <div className="filmCard__body">
        <div className="filmCard__metaTop">
          <span className="genreTag">{film.genre}</span>
          <span className="episodesTag">{film.episodes}</span>
          {feedback && (
            <span className={ratingBadgeClass(feedback.rating)} title={feedback.note || feedback.rating}>
              {feedback.rating}
            </span>
          )}
        </div>

        <h2 className="filmCard__title">{film.title}</h2>

        <p className="filmCard__creator">
          {film.creator} · {film.views} Aufrufe · {film.year}
        </p>

        <p className="filmCard__summary">{film.summary}</p>

        <div className="filmCard__footer">
          <button
            type="button"
            className={`watchedToggleBtn ${watched ? 'watchedToggleBtn--active' : ''}`}
            aria-pressed={watched}
            onClick={(e) => {
              e.stopPropagation();
              onToggleWatched(film.id);
            }}
          >
            {watched ? '✓ Gesehen' : 'Als gesehen markieren'}
          </button>
        </div>
      </div>
    </article>
  );
}
