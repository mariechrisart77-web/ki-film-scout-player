import { usePreviewsAllowed } from '../lib/mainPlayback';
import { memo, useEffect, useRef, useState } from 'react';
import type { AdultRating, EpornerVideo, LiveChannel } from '../model/liveTv';
import { AnimatedEpornerThumb, epornerRatingKey } from './EpornerSection';
import type { AdultTileItem } from '../lib/adultMix';
import { AdultLiveThumb } from './FilmWallOverlay';

function useInView<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => setInView(entries.some((e) => e.isIntersecting)),
      { threshold: 0.3 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, inView };
}

interface AdultMixCardProps {
  item: AdultTileItem;
  variant: 'shelf' | 'grid';
  rating?: AdultRating;
  onRate?: (itemId: string, rating: AdultRating | null) => void;
  onPlayLive: (channel: LiveChannel) => void;
  onPlayClip: (video: EpornerVideo) => void;
}

/** Eingestreute Porno-Kachel in den Film-Regalen / im Film-Raster. */
export const AdultMixCard = memo(function AdultMixCard({
  item,
  variant,
  rating,
  onRate,
  onPlayLive,
  onPlayClip,
}: AdultMixCardProps) {
  const { ref, inView } = useInView<HTMLDivElement>();
  const isLive = item.kind === 'live';
  const previewsAllowed = usePreviewsAllowed();
  const title = isLive ? item.channel.name : item.video.title;
  const rateKey = isLive ? item.channel.id : epornerRatingKey(item.video.id);
  const play = () => {
    if (item.kind === 'live') onPlayLive(item.channel);
    else onPlayClip(item.video);
  };
  return (
    <div
      ref={ref}
      className={(variant === 'shelf' ? 'kfShelfCard' : 'adultGridCard') + ' adultMixCard' + (rating === 'up' ? ' adultMixCard--top' : '')}
      data-adult-kind={isLive ? 'live' : 'clip'}
      role="button"
      tabIndex={0}
      onClick={play}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          play();
        }
      }}
      aria-label={title + ' abspielen'}
    >
      <div className={variant === 'shelf' ? 'kfShelfCard__thumbWrap' : 'adultGridCard__thumbWrap'}>
        {item.kind === 'live' ? (
          <AdultLiveThumb channel={item.channel} active={inView && previewsAllowed} />
        ) : (
          <AnimatedEpornerThumb video={item.video} animate={inView} />
        )}
        <span className="kfWallTile__adultBadge" aria-label="18+">🔞</span>
        <span className="adultMixCard__kind">{isLive ? '🔴 LIVE' : '🎬 CLIP'}</span>
        {rating === 'up' && <span className="adultMixCard__top">👍</span>}
        {onRate && (
          <div className="adultMixCard__rate" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={'kfWallRateBtn ' + (rating === 'up' ? 'kfWallRateBtn--up' : '')}
              onClick={() => onRate(rateKey, rating === 'up' ? null : 'up')}
              aria-label="Gut – nach oben"
            >
              👍
            </button>
            <button
              type="button"
              className={'kfWallRateBtn ' + (rating === 'down' ? 'kfWallRateBtn--down' : '')}
              onClick={() => onRate(rateKey, rating === 'down' ? null : 'down')}
              aria-label="Ausblenden"
            >
              👎
            </button>
          </div>
        )}
      </div>
      <span className={variant === 'shelf' ? 'kfShelfCard__title' : 'adultGridCard__title'}>{title}</span>
      <span className={variant === 'shelf' ? 'kfShelfCard__meta' : 'adultGridCard__meta'}>
        🔞 {isLive ? '18+ Live-Sender' : item.kind === 'clip' && item.video.lengthMin ? item.video.lengthMin : '18+ Clip'}
      </span>
    </div>
  );
});
