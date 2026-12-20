import type { FeedbackEntry, Film, PlaybackProgressEntry } from '../model/film';
import { formatProgressTime, isResumableProgress, progressPercent } from '../lib/userStateStore';
import { platformName } from '../model/film';
import Thumb from './Thumb';

interface FilmCardProps {
  film: Film;
  feedback?: FeedbackEntry;
  watched: boolean;
  saved: boolean;
  seriesCount?: number;
  progress?: PlaybackProgressEntry;
  onSelect: (film: Film) => void;
  onToggleWatched: (filmId: string) => void;
  onToggleWatchlist: (filmId: string) => void;
}

function ratingBadgeClass(rating: string): string {
  if (rating.startsWith('🔥')) return 'ratingBadge ratingBadge--fire';
  if (rating.startsWith('👍')) return 'ratingBadge ratingBadge--up';
  return 'ratingBadge ratingBadge--down';
}

export default function FilmCard({
  film,
  feedback,
  watched,
  saved,
  seriesCount,
  progress,
  onSelect,
  onToggleWatched,
  onToggleWatchlist,
}: FilmCardProps) {
  const dubbedTracks = film.audioTracks.filter((t) => t === 'DE' || t === 'ES');
  const hasResume = isResumableProgress(progress);
  const resumePct = hasResume ? progressPercent(progress) : 0;

  return (
    <article
      className={`filmCard ${watched ? 'filmCard--watched' : ''}`}
      onClick={() => onSelect(film)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(film);
        }
      }}
    >
      <div className="filmCard__thumbWrap">
        <Thumb film={film} className="filmCard__thumb" />

        <div className="filmCard__badgesTop">
          {watched && (
            <span className="watchedBadge" title="Als gesehen markiert">
              ✓ Gesehen
            </span>
          )}
          {saved && (
            <span className="savedBadge" title="Auf deiner Merkliste">
              🔖 Gemerkt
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
        {hasResume && progress && (
          <>
            <span className="resumePill">▶ Weiter ab {formatProgressTime(progress.positionSec)}</span>
            <span className="resumeBarTrack" aria-hidden="true">
              <span className="resumeBarFill" style={{ width: `${resumePct}%` }} />
            </span>
          </>
        )}

        <div className="filmCard__playOverlay" aria-hidden="true">
          <span className="filmCard__playIcon">▶</span>
        </div>
      </div>

      <div className="filmCard__body">
        <div className="filmCard__metaTop">
          <span className="genreTag">{film.genre}</span>
          <span className="episodesTag">{film.episodes}</span>
          {seriesCount && seriesCount >= 2 && (
            <span className="seriesBadge" title="Teil einer Reihe im Katalog">
              Reihe · {seriesCount} Teile
            </span>
          )}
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
            className={`watchlistToggleBtn ${saved ? 'watchlistToggleBtn--active' : ''}`}
            aria-pressed={saved}
            onClick={(e) => {
              e.stopPropagation();
              onToggleWatchlist(film.id);
            }}
          >
            {saved ? '🔖 Gemerkt' : '🔖 Merken'}
          </button>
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
