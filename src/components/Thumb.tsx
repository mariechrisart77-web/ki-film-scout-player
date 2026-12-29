import { useState } from 'react';
import type { Film } from '../model/film';
import { backdropStyle } from './ChannelBackdrop';

interface ThumbProps {
  film: Pick<Film, 'title' | 'thumbnail' | 'adult' | 'genre'>;
  className: string;
}

/** Bild mit dunkler Fallback-Karte, falls kein Thumbnail existiert oder das Laden fehlschlägt. */
export default function Thumb({ film, className }: ThumbProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!film.thumbnail || failedSrc === film.thumbnail) {
    return (
      <div className={`${className} thumbFallback ${film.adult ? 'thumbFallback--adult' : ''}`} role="img" aria-label={film.title} style={backdropStyle(film.title, Boolean(film.adult))}>
        <span className="thumbFallback__icon" aria-hidden="true">{film.adult ? '18+' : '▶'}</span>
        <span className="thumbFallback__title">{film.title}</span>
      </div>
    );
  }

  return (
    <img
      src={film.thumbnail}
      alt={film.title}
      className={className}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(film.thumbnail)}
    />
  );
}
