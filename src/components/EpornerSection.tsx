import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { AdultRating, EpornerCategory, EpornerVideo } from '../model/liveTv';

const DEFAULT_CATEGORIES: EpornerCategory[] = [
  { id: 'all', label: 'Top Woche', query: 'all', order: 'top-weekly' },
  { id: 'hd', label: 'HD 1080p', query: '1080p', order: 'top-weekly' },
  { id: 'milf', label: 'MILF', query: 'milf', order: 'top-weekly' },
  { id: 'fetish', label: 'Fetish & BDSM', query: 'bdsm fetish', order: 'top-weekly' },
  { id: 'latina', label: 'Latina', query: 'latina', order: 'top-weekly' },
  { id: 'lesbian', label: 'Lesbian', query: 'lesbian', order: 'top-weekly' },
  { id: 'threesome', label: 'Threesome', query: 'threesome', order: 'top-weekly' },
  { id: 'pov', label: 'POV', query: 'pov', order: 'top-weekly' },
  { id: 'anal', label: 'Anal', query: 'anal', order: 'top-weekly' },
  { id: 'amateur', label: 'Amateur', query: 'amateur', order: 'top-weekly' },
  { id: 'german', label: 'Deutsch', query: 'german', order: 'top-weekly' },
  { id: 'spanish', label: 'Spanisch', query: 'spanish', order: 'top-weekly' },
];

export function epornerRatingKey(videoId: string): string {
  return `eporner:${videoId}`;
}

interface AnimatedThumbProps {
  video: EpornerVideo;
  animate: boolean;
}

export const AnimatedEpornerThumb = memo(function AnimatedEpornerThumb({
  video,
  animate,
}: AnimatedThumbProps) {
  const frames = video.thumbs && video.thumbs.length > 1 ? video.thumbs : video.thumb ? [video.thumb] : [];
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [video.id]);

  useEffect(() => {
    if (!animate || frames.length <= 1) return;
    const timer = window.setInterval(() => {
      setIdx((prev) => (prev + 1) % frames.length);
    }, 900);
    return () => window.clearInterval(timer);
  }, [animate, frames.length]);

  const src = frames[idx] || video.thumb;
  return src ? (
    <img src={src} alt={video.title} loading="lazy" className="epornerCard__img" />
  ) : (
    <div className="epornerCard__placeholder">🎬</div>
  );
});

interface EpornerSectionProps {
  videos: EpornerVideo[];
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  activeVideoId?: string;
  query: string;
  order: string;
  activeCatId: string;
  adultRatings: Record<string, AdultRating>;
  topOnly: boolean;
  showHidden: boolean;
  onSelectCategory: (cat: EpornerCategory) => void;
  onSearchSubmit: (q: string) => void;
  onChangeOrder: (order: string) => void;
  onLoadMore: () => void;
  onPlayVideo: (video: EpornerVideo) => void;
  onRate: (itemId: string, rating: AdultRating | null) => void;
  onOpenWall: () => void;
}

export default function EpornerSection({
  videos,
  loading,
  error,
  hasMore,
  activeVideoId,
  query,
  order,
  activeCatId,
  adultRatings,
  topOnly,
  showHidden,
  onSelectCategory,
  onSearchSubmit,
  onChangeOrder,
  onLoadMore,
  onPlayVideo,
  onRate,
  onOpenWall,
}: EpornerSectionProps) {
  const [searchInput, setSearchInput] = useState(query === 'all' ? '' : query);
  const [visibleIds, setVisibleIds] = useState<Set<string>>(() => new Set());
  const gridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSearchInput(query === 'all' ? '' : query);
  }, [query]);

  const displayVideos = useMemo(() => {
    const filtered = videos.filter((v) => {
      const r = adultRatings[epornerRatingKey(v.id)];
      if (topOnly && r !== 'up') return false;
      if (!showHidden && r === 'down') return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const ra = adultRatings[epornerRatingKey(a.id)];
      const rb = adultRatings[epornerRatingKey(b.id)];
      const rank = (r?: AdultRating) => (r === 'up' ? 0 : r === 'down' ? 2 : 1);
      return rank(ra) - rank(rb);
    });
  }, [videos, adultRatings, topOnly, showHidden]);

  // Animate thumbnail previews only for currently visible cards (max 6 on mobile)
  useEffect(() => {
    const root = gridRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const vis = new Set<string>();
    const maxAnimated = window.innerWidth <= 900 ? 6 : 12;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.epornerId;
          if (!id) continue;
          if (entry.isIntersecting) vis.add(id);
          else vis.delete(id);
        }
        setVisibleIds(new Set([...vis].slice(0, maxAnimated)));
      },
      { threshold: 0.2 }
    );
    const nodes = root.querySelectorAll('[data-eporner-id]');
    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [displayVideos]);

  return (
    <div className="epornerSection">
      <div className="epornerSection__head">
        <div className="epornerSection__titleRow">
          <h3 className="epornerSection__title">🎬 Eporner Clips</h3>
          <button
            type="button"
            className="epornerSection__wallBtn"
            onClick={onOpenWall}
          >
            ▦ Clips-Kacheln
          </button>
        </div>

        <form
          className="epornerSearchForm"
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit(searchInput.trim() || 'all');
          }}
        >
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Eporner durchsuchen (z. B. milf, bdsm, latina)…"
            className="epornerSearchForm__input"
          />
          <select
            className="epornerSearchForm__order"
            value={order}
            onChange={(e) => onChangeOrder(e.target.value)}
            aria-label="Sortierung"
          >
            <option value="top-weekly">Top Woche</option>
            <option value="most-popular">Beliebt</option>
            <option value="latest">Neueste</option>
            <option value="longest">Längste</option>
            <option value="top-rated">Bestbewertet</option>
          </select>
          <button type="submit" className="epornerSearchForm__btn">
            Suchen
          </button>
        </form>

        <div className="tvGuideCatRow" role="group" aria-label="Eporner Kategorien">
          {DEFAULT_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`tvGuideCatChip ${activeCatId === cat.id ? 'tvGuideCatChip--active' : ''}`}
              onClick={() => onSelectCategory(cat)}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="remoteStatus remoteStatus--error">{error}</div>
      )}

      {loading && videos.length === 0 ? (
        <div className="remoteStatus">⏳ Eporner Clips werden geladen…</div>
      ) : displayVideos.length === 0 ? (
        <div className="remoteStatus">
          {topOnly
            ? 'Noch keine Eporner-Clips mit 👍 markiert.'
            : 'Keine Clips für diesen Filter gefunden.'}
        </div>
      ) : (
        <div className="epornerGrid" ref={gridRef}>
          {displayVideos.map((v) => {
            const key = epornerRatingKey(v.id);
            const rating = adultRatings[key];
            const isActive = activeVideoId === v.id;
            return (
              <div
                key={v.id}
                data-eporner-id={v.id}
                className={`epornerCard ${isActive ? 'epornerCard--active' : ''} ${
                  rating === 'up' ? 'epornerCard--top' : ''
                } ${rating === 'down' ? 'epornerCard--hidden' : ''}`}
              >
                <button
                  type="button"
                  className="epornerCard__media"
                  onClick={() => onPlayVideo(v)}
                >
                  <AnimatedEpornerThumb video={v} animate={visibleIds.has(v.id)} />
                  {v.lengthMin && (
                    <span className="epornerCard__dur">{v.lengthMin}</span>
                  )}
                  {rating === 'up' && (
                    <span className="epornerCard__topBadge">👍 Top</span>
                  )}
                  {isActive && (
                    <span className="epornerCard__playingBadge">▶ Läuft</span>
                  )}
                </button>
                <div className="epornerCard__footer">
                  <button
                    type="button"
                    className="epornerCard__title"
                    onClick={() => onPlayVideo(v)}
                    title={v.title}
                  >
                    {v.title}
                  </button>
                  <div className="epornerCard__metaRow">
                    <span className="epornerCard__meta">
                      {v.rate ? `★ ${v.rate}` : ''}
                    </span>
                    <div className="adultRateBtns">
                      <button
                        type="button"
                        className={`adultRateBtn ${rating === 'up' ? 'adultRateBtn--up' : ''}`}
                        onClick={() => onRate(key, rating === 'up' ? null : 'up')}
                        aria-label="Als Top nach oben setzen"
                        title="Gut – nach oben"
                      >
                        👍
                      </button>
                      <button
                        type="button"
                        className={`adultRateBtn ${rating === 'down' ? 'adultRateBtn--down' : ''}`}
                        onClick={() => onRate(key, rating === 'down' ? null : 'down')}
                        aria-label="Ausblenden"
                        title="Schlecht – ausblenden"
                      >
                        👎
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {hasMore && !loading && (
        <div className="epornerMoreWrap">
          <button
            type="button"
            className="epornerMoreBtn"
            onClick={onLoadMore}
          >
            Mehr Clips laden
          </button>
        </div>
      )}
    </div>
  );
}
