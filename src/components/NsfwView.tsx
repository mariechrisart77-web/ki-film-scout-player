import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';

export interface NsfwVideo {
  id: string;
  title: string;
  duration: string;
  lengthSec: number;
  views: number;
  rate: string;
  added: string;
  thumbnail: string;
  thumbnails: string[];
  embedUrl: string;
  sourceUrl: string;
  keywords: string[];
  is4k: boolean;
}

type NsfwCategory = '4k' | 'ai' | '3d' | 'popular' | 'newest';

interface NsfwApiResponse {
  items: NsfwVideo[];
  page: number;
  hasMore: boolean;
  totalFiltered: number;
  category: string;
  error?: string;
}

const CATEGORIES: { id: NsfwCategory; label: string }[] = [
  { id: '4k', label: '🔥 4K Top' },
  { id: 'ai', label: '🤖 KI Realistisch' },
  { id: '3d', label: '🎨 3D & Animation' },
  { id: 'popular', label: '⭐ Beliebt' },
  { id: 'newest', label: '🆕 Neueste' },
];

function formatViews(views: number): string {
  if (!views || views < 0) return '';
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1).replace('.0', '')}M Aufrufe`;
  if (views >= 1_000) return `${Math.round(views / 1_000)}K Aufrufe`;
  return `${views} Aufrufe`;
}

interface NsfwViewProps {
  openWallSignal?: number;
}

export default function NsfwView({ openWallSignal = 0 }: NsfwViewProps) {
  const [category, setCategory] = useState<NsfwCategory>('4k');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<NsfwVideo[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeVideo, setActiveVideo] = useState<NsfwVideo | null>(null);

  const [wallOpen, setWallOpen] = useState(false);
  const [wallOffset, setWallOffset] = useState(0);
  const lastWallSignalRef = useRef(openWallSignal);
  const playerTopRef = useRef<HTMLDivElement | null>(null);

  const fetchVideos = useCallback(
    async (cat: NsfwCategory, q: string, targetPage: number, append: boolean) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }
      try {
        const params = new URLSearchParams({
          category: cat,
          page: String(targetPage),
        });
        if (q.trim()) params.set('q', q.trim());
        const res = await fetch(`/api/nsfw/videos?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: NsfwApiResponse = await res.json();
        const incoming = Array.isArray(data.items) ? data.items : [];
        setItems((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((v) => v.id));
          return [...prev, ...incoming.filter((v) => !seen.has(v.id))];
        });
        setPage(targetPage);
        setHasMore(Boolean(data.hasMore));
      } catch {
        if (!append) {
          setError('Videos konnten gerade nicht geladen werden. Bitte kurz erneut versuchen.');
          setItems([]);
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    void fetchVideos(category, activeQuery, 1, false);
  }, [category, activeQuery, fetchVideos]);

  // Open 8er-Wall when header button signals
  useEffect(() => {
    if (openWallSignal > lastWallSignalRef.current) {
      lastWallSignalRef.current = openWallSignal;
      setWallOffset(0);
      setWallOpen(true);
    }
  }, [openWallSignal]);

  // Close wall on Escape
  useEffect(() => {
    if (!wallOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWallOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wallOpen]);

  const handleSelectVideo = useCallback((video: NsfwVideo) => {
    setActiveVideo(video);
    setWallOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleNextVideo = useCallback(() => {
    if (!items.length) return;
    if (!activeVideo) {
      setActiveVideo(items[0]);
      return;
    }
    const idx = items.findIndex((v) => v.id === activeVideo.id);
    const next = items[(idx + 1) % items.length];
    setActiveVideo(next);
  }, [items, activeVideo]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveQuery('');
  };

  const handleSelectCategory = (cat: NsfwCategory) => {
    setCategory(cat);
    if (activeQuery) {
      setSearchInput('');
      setActiveQuery('');
    }
  };

  const wallTiles = useMemo(() => {
    if (items.length <= 8) return items;
    const out: NsfwVideo[] = [];
    for (let i = 0; i < 8; i++) {
      out.push(items[(wallOffset + i) % items.length]);
    }
    return out;
  }, [items, wallOffset]);

  const handleNextWallBatch = () => {
    if (items.length <= 8) return;
    const nextOffset = (wallOffset + 8) % items.length;
    setWallOffset(nextOffset);
    // Pre-fetch next page if we're wrapping close to end
    if (nextOffset + 8 >= items.length && hasMore && !loadingMore) {
      void fetchVideos(category, activeQuery, page + 1, true);
    }
  };

  const activeCategoryLabel =
    activeQuery
      ? `Suche: „${activeQuery}“`
      : CATEGORIES.find((c) => c.id === category)?.label || '4K Top';

  return (
    <section className="nsfwView" aria-label="18+ Bereich">
      {/* Sticky Sandboxed Player when a video is active */}
      {activeVideo && (
        <div className="nsfwPlayerSticky" ref={playerTopRef}>
          <div className="nsfwPlayerBox">
            <iframe
              key={activeVideo.id}
              src={activeVideo.embedUrl}
              title={activeVideo.title}
              className="nsfwPlayer__iframe"
              sandbox="allow-scripts allow-same-origin allow-presentation"
              allow="fullscreen; picture-in-picture; autoplay"
              allowFullScreen
              referrerPolicy="no-referrer"
            />
          </div>
          <div className="nsfwPlayerBar">
            <div className="nsfwPlayerBar__meta">
              <h2 className="nsfwPlayerBar__title" title={activeVideo.title}>
                {activeVideo.title}
              </h2>
              <div className="nsfwPlayerBar__sub">
                {activeVideo.is4k && <span className="nsfwBadge nsfwBadge--4k">4K</span>}
                {activeVideo.duration && <span>{activeVideo.duration}</span>}
                {activeVideo.rate && Number(activeVideo.rate) > 0 && (
                  <span>★ {activeVideo.rate}</span>
                )}
              </div>
            </div>
            <div className="nsfwPlayerBar__actions">
              {items.length > 1 && (
                <button
                  type="button"
                  className="nsfwBarBtn nsfwBarBtn--primary"
                  onClick={handleNextVideo}
                  title="Nächstes Video abspielen"
                >
                  Nächstes ▶
                </button>
              )}
              <a
                href={activeVideo.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="nsfwBarBtn"
                title="Original auf Eporner öffnen"
              >
                ↗ Original
              </a>
              <button
                type="button"
                className="nsfwBarBtn nsfwBarBtn--close"
                onClick={() => setActiveVideo(null)}
                aria-label="Player schließen"
                title="Player schließen"
              >
                ✕
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Search + Category Pills */}
      <div className="nsfwControls">
        <form className="nsfwSearchForm" onSubmit={handleSearchSubmit} role="search">
          <span className="nsfwSearchForm__icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            className="nsfwSearchForm__input"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="18+ Videos suchen…"
            aria-label="18+ Videos suchen"
          />
          {(searchInput || activeQuery) && (
            <button
              type="button"
              className="nsfwSearchForm__clear"
              onClick={handleClearSearch}
              aria-label="Suche leeren"
            >
              ✕
            </button>
          )}
          <button type="submit" className="nsfwSearchForm__submit">
            Suchen
          </button>
        </form>

        <div className="nsfwCatRow" role="tablist" aria-label="18+ Kategorien">
          {CATEGORIES.map((cat) => {
            const isActive = !activeQuery && category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`nsfwCatPill ${isActive ? 'nsfwCatPill--active' : ''}`}
                onClick={() => handleSelectCategory(cat.id)}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Status / Loading / Grid */}
      {loading ? (
        <div className="nsfwGrid" aria-label="Videos werden geladen">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="nsfwCard nsfwCard--skeleton">
              <div className="nsfwCard__thumb" />
              <div className="nsfwCard__body">
                <div className="nsfwSkelLine" />
                <div className="nsfwSkelLine nsfwSkelLine--short" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="nsfwEmpty">
          <p>{error}</p>
          <button
            type="button"
            className="nsfwLoadMoreBtn"
            onClick={() => void fetchVideos(category, activeQuery, 1, false)}
          >
            ↻ Erneut laden
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="nsfwEmpty">
          <p>Keine passenden Videos gefunden. Probier eine andere Suche oder Kategorie.</p>
          {activeQuery && (
            <button type="button" className="nsfwLoadMoreBtn" onClick={handleClearSearch}>
              Suche zurücksetzen
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="nsfwGrid">
            {items.map((video) => {
              const isPlaying = activeVideo?.id === video.id;
              return (
                <button
                  key={video.id}
                  type="button"
                  className={`nsfwCard ${isPlaying ? 'nsfwCard--active' : ''}`}
                  onClick={() => handleSelectVideo(video)}
                >
                  <div className="nsfwCard__thumb">
                    <img
                      src={video.thumbnail}
                      alt={video.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="nsfwCard__img"
                    />
                    <div className="nsfwCard__topBadges">
                      {video.is4k && <span className="nsfwBadge nsfwBadge--4k">4K</span>}
                      {video.rate && Number(video.rate) > 0 && (
                        <span className="nsfwBadge nsfwBadge--rate">★ {video.rate}</span>
                      )}
                    </div>
                    {video.duration && (
                      <span className="nsfwCard__duration">{video.duration}</span>
                    )}
                    {isPlaying && (
                      <span className="nsfwCard__playingTag">▶ Läuft</span>
                    )}
                  </div>
                  <div className="nsfwCard__body">
                    <h3 className="nsfwCard__title">{video.title}</h3>
                    {video.views > 0 && (
                      <span className="nsfwCard__views">{formatViews(video.views)}</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {hasMore && (
            <div className="nsfwFooter">
              <button
                type="button"
                className="nsfwLoadMoreBtn"
                disabled={loadingMore}
                onClick={() => void fetchVideos(category, activeQuery, page + 1, true)}
              >
                {loadingMore ? 'Lädt…' : 'Mehr laden'}
              </button>
            </div>
          )}
        </>
      )}

      {/* 8er-Wall Overlay */}
      {wallOpen &&
        createPortal(
          <div
            className="kfWallOverlay"
            role="dialog"
            aria-modal="true"
            aria-label="18+ 8er-Wall"
            onClick={() => setWallOpen(false)}
          >
            <div className="kfWallSheet nsfwWallSheet" onClick={(e) => e.stopPropagation()}>
              <header className="kfWallHeader">
                <div className="kfWallHeader__titleWrap">
                  <h2 className="kfWallHeader__title">🔞 8er-Wall</h2>
                  <span className="kfWallHeader__sub">
                    {activeCategoryLabel} · {items.length} Videos geladen
                  </span>
                </div>
                <div className="kfWallHeader__actions">
                  {items.length > 8 && (
                    <button
                      type="button"
                      className="kfWallBtn kfWallBtn--next"
                      onClick={handleNextWallBatch}
                    >
                      ↻ Neue 8
                    </button>
                  )}
                  <button
                    type="button"
                    className="kfWallBtn kfWallBtn--close"
                    onClick={() => setWallOpen(false)}
                    aria-label="8er-Wall schließen"
                  >
                    ✕ Schließen
                  </button>
                </div>
              </header>

              {wallTiles.length === 0 ? (
                <div className="nsfwEmpty">Keine Videos in dieser Auswahl.</div>
              ) : (
                <div className="nsfwWallGrid">
                  {wallTiles.map((video) => (
                    <button
                      key={video.id}
                      type="button"
                      className="nsfwWallTile"
                      onClick={() => handleSelectVideo(video)}
                    >
                      <div className="nsfwWallTile__thumb">
                        <img
                          src={video.thumbnail}
                          alt={video.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                        />
                        <div className="nsfwCard__topBadges">
                          {video.is4k && <span className="nsfwBadge nsfwBadge--4k">4K</span>}
                        </div>
                        {video.duration && (
                          <span className="nsfwCard__duration">{video.duration}</span>
                        )}
                        <span className="nsfwWallTile__play" aria-hidden="true">▶</span>
                      </div>
                      <span className="nsfwWallTile__title">{video.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </section>
  );
}
