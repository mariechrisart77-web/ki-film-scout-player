import { usePreviewsAllowed } from '../lib/mainPlayback';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Film } from '../model/film';
import type { AdultRating, EpornerVideo, LiveChannel } from '../model/liveTv';
import Thumb from './Thumb';
import Hls from 'hls.js';
import useWallPreviews from './useWallPreviews';
import useDualWall from './useDualWall';
import ChannelBackdrop, { backdropStyle, rememberFrame } from './ChannelBackdrop';
import AdCoverOverlay from './AdCoverOverlay';
import { AnimatedEpornerThumb, epornerRatingKey } from './EpornerSection';
import {
  adultTileToWallItem,
  buildAdultMixFeed,
  buildSprinklePool,
  useAdultChannels,
  useAdultMix,
  useSprinklePref,
  releaseAdultLoad,
} from '../lib/adultMix';

export type FilmWallFilter = 'ALL' | 'ADULT' | 'ES' | 'DE';

export type FilmWallItem =
  | { kind: 'film'; key: string; film: Film }
  | { kind: 'adultLive'; key: string; channel: LiveChannel }
  | { kind: 'clip'; key: string; video: EpornerVideo };

interface FilmWallOverlayProps {
  films: Film[];
  initialFilter?: FilmWallFilter;
  adultRatings?: Record<string, AdultRating>;
  onRateItem?: (itemId: string, rating: AdultRating | null) => void;
  onPlayAdultLive?: (channel: LiveChannel) => void;
  onPlayAdultClip?: (video: EpornerVideo) => void;
  onSelectFilm: (film: Film) => void;
  onClose: () => void;
}

export default function FilmWallOverlay({
  films,
  initialFilter = 'ALL',
  adultRatings = {},
  onRateItem,
  onPlayAdultLive,
  onPlayAdultClip,
  onSelectFilm,
  onClose,
}: FilmWallOverlayProps) {
  const [mode, setMode] = useState<'normal' | 'adult'>(initialFilter === 'ADULT' ? 'adult' : 'normal');
  const [lang, setLang] = useState<'ALL' | 'ES' | 'DE'>(
    initialFilter === 'ES' ? 'ES' : initialFilter === 'DE' ? 'DE' : 'ALL'
  );
  const [gridRoot, setGridRoot] = useState<HTMLDivElement | null>(null);
  const previewsAllowed = usePreviewsAllowed();
  const [sprinkleOn, setSprinkleOn] = useSprinklePref();
  const mixClips = useAdultMix(true);
  const adultChannels = useAdultChannels(true);

  useDualWall(true, '.detailPage .playerStage');

  useEffect(() => {
    releaseAdultLoad();
  }, []);

  const normalFilms = useMemo(() => {
    let pool = films.filter((f) => !f.adult);
    if (lang === 'ES') {
      pool = pool.filter((f) => f.audioTracks.includes('ES') || f.language.toLowerCase().includes('span'));
    } else if (lang === 'DE') {
      pool = pool.filter((f) => f.audioTracks.includes('DE') || f.language.toLowerCase().includes('deut'));
    }
    return pool;
  }, [films, lang]);

  const adultFilms = useMemo(() => films.filter((f) => f.adult), [films]);

  const items: FilmWallItem[] = useMemo(() => {
    if (mode === 'adult') {
      const feed = buildAdultMixFeed(adultChannels, mixClips, adultRatings).map(adultTileToWallItem);
      const adultItems: FilmWallItem[] = feed.map((it) =>
        it.kind === 'clip'
          ? { kind: 'clip', key: it.key, video: it.video }
          : { kind: 'adultLive', key: it.key, channel: (it as { channel: LiveChannel }).channel }
      );
      const filmItems: FilmWallItem[] = adultFilms.map((f) => ({ kind: 'film', key: f.id, film: f }));
      // 18+ Filme (falls vorhanden) zwischen die gemischten 18+ Kacheln
      const out: FilmWallItem[] = [];
      let fi = 0;
      adultItems.forEach((it, i) => {
        out.push(it);
        if ((i + 1) % 6 === 0 && fi < filmItems.length) out.push(filmItems[fi++]);
      });
      while (fi < filmItems.length) out.push(filmItems[fi++]);
      return out;
    }
    const pool = sprinkleOn ? buildSprinklePool(adultChannels, mixClips, adultRatings) : [];
    const out: FilmWallItem[] = [];
    let p = 0;
    normalFilms.forEach((film, i) => {
      out.push({ kind: 'film', key: film.id, film });
      if ((i + 1) % 4 === 0 && p < pool.length) {
        const a = pool[p++];
        if (a.kind === 'live') out.push({ kind: 'adultLive', key: 'sp-' + a.key, channel: a.channel });
        else out.push({ kind: 'clip', key: 'sp-' + a.key, video: a.video });
      }
    });
    return out;
  }, [mode, adultChannels, mixClips, adultRatings, adultFilms, normalFilms, sprinkleOn]);

  const itemsKey = useMemo(
    () => mode + lang + (sprinkleOn ? '1' : '0') + JSON.stringify(items.map((it) => it.key)),
    [mode, lang, sprinkleOn, items]
  );
  const activeLive = useWallPreviews(gridRoot, itemsKey);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const rateBar = (key: string) => {
    if (!onRateItem) return null;
    const r = adultRatings[key];
    return (
      <div className="kfWallTile__rateBar" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={'kfWallRateBtn ' + (r === 'up' ? 'kfWallRateBtn--up' : '')}
          onClick={() => onRateItem(key, r === 'up' ? null : 'up')}
          aria-label="Gut – nach oben"
        >
          👍
        </button>
        <button
          type="button"
          className={'kfWallRateBtn ' + (r === 'down' ? 'kfWallRateBtn--down' : '')}
          onClick={() => onRateItem(key, r === 'down' ? null : 'down')}
          aria-label="Ausblenden"
        >
          👎
        </button>
      </div>
    );
  };

  const overlay = (
    <div className="kfWallOverlay kfWallOverlay--dual" role="dialog" aria-modal="false" aria-label="Film-Kacheln">
      <div className="kfWallSheet kfWallSheet--scroll" onClick={(e) => e.stopPropagation()}>
        <header className="kfWallHeader">
          <div className="kfWallSwitch" role="tablist" aria-label="Normal oder 18+">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'normal'}
              className={'kfWallSwitch__btn ' + (mode === 'normal' ? 'kfWallSwitch__btn--active' : '')}
              onClick={() => setMode('normal')}
            >
              Normal
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'adult'}
              className={'kfWallSwitch__btn kfWallSwitch__btn--adult ' + (mode === 'adult' ? 'kfWallSwitch__btn--active' : '')}
              onClick={() => setMode('adult')}
            >
              🔞 18+
            </button>
          </div>
          <div className="kfWallHeader__actions">
            {mode === 'normal' && (
              <>
              {(['ES', 'DE'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  className={'kfWallLangBtn ' + (lang === l ? 'kfWallLangBtn--active' : '')}
                  aria-pressed={lang === l}
                  aria-label={l === 'ES' ? 'Nur spanische Filme' : 'Nur deutsche Filme'}
                  onClick={() => setLang((prev) => (prev === l ? 'ALL' : l))}
                >
                  {l === 'ES' ? '🇪🇸' : '🇩🇪'}
                </button>
              ))}
              <button
                type="button"
                role="switch"
                aria-checked={sprinkleOn}
                aria-label="18+ Livesender einstreuen"
                title={'18+ Livesender einstreuen: ' + (sprinkleOn ? 'An' : 'Aus')}
                className={'kfSprinkleToggle kfSprinkleToggle--icon ' + (sprinkleOn ? 'kfSprinkleToggle--on' : '')}
                onClick={() => setSprinkleOn(!sprinkleOn)}
              >
                🔞
              </button>
              </>
            )}
            <button
              type="button"
              className="kfWallBtn kfWallBtn--close"
              onClick={onClose}
              aria-label="Film-Kacheln schließen"
            >
              ✕
            </button>
          </div>
        </header>

        {items.length === 0 ? (
          <div className="kfWallEmpty">Keine Titel in dieser Auswahl</div>
        ) : (
          <div className="kfWallGrid kfWallGrid--scroll" ref={setGridRoot} data-wall-mode={mode}>
            {items.map((it) => {
              if (it.kind === 'clip') {
                const key = epornerRatingKey(it.video.id);
                const r = adultRatings[key];
                return (
                  <div
                    key={it.key}
                    data-wall-id={it.key}
                    data-adult-kind="clip"
                    role="button"
                    tabIndex={0}
                    className={'kfWallTile kfWallTile--adult kfWallTile--clip ' + (r === 'up' ? 'kfWallTile--top' : '')}
                    onClick={() => onPlayAdultClip?.(it.video)}
                    aria-label={it.video.title + ' abspielen'}
                  >
                    <AnimatedEpornerThumb video={it.video} animate={previewsAllowed && activeLive.has(it.key)} />
                    <span className="kfWallTile__adultBadge" aria-label="18+">🔞</span>
                    <div className="kfWallTile__topBadges kfWallTile__topBadges--adult">
                      {r === 'up' && <span className="kfWallTile__topTag">👍</span>}
                      {it.video.lengthMin && <span className="kfWallTile__durTag">{it.video.lengthMin}</span>}
                    </div>
                    {rateBar(key)}
                    <div className="kfWallTile__footer">
                      <span className="kfWallTile__flag">🎬</span>
                      <span className="kfWallTile__name">{it.video.title}</span>
                    </div>
                  </div>
                );
              }
              if (it.kind === 'adultLive') {
                const ch = it.channel;
                const r = adultRatings[ch.id];
                return (
                  <div
                    key={it.key}
                    data-wall-id={it.key}
                    data-adult-kind="live"
                    role="button"
                    tabIndex={0}
                    className={'kfWallTile kfWallTile--adult kfWallTile--adultLive ' + (r === 'up' ? 'kfWallTile--top' : '')}
                    onClick={() => onPlayAdultLive?.(ch)}
                    aria-label={ch.name + ' abspielen'}
                  >
                    <AdultLiveThumb channel={ch} active={previewsAllowed && activeLive.has(it.key)} />
                    <span className="kfWallTile__adultBadge" aria-label="18+">🔞</span>
                    {r === 'up' && (
                      <div className="kfWallTile__topBadges kfWallTile__topBadges--adult">
                        <span className="kfWallTile__topTag">👍</span>
                      </div>
                    )}
                    {rateBar(ch.id)}
                    <div className="kfWallTile__footer">
                      <span className="kfWallTile__flag">🔴</span>
                      <span className="kfWallTile__name">{ch.name}</span>
                    </div>
                  </div>
                );
              }
              const film = it.film;
              const langBadge =
                film.audioTracks.length > 0
                  ? film.audioTracks.slice(0, 2).join('·')
                  : film.language.slice(0, 2).toUpperCase();
              return (
                <button
                  key={it.key}
                  type="button"
                  className="kfWallTile kfFilmTile"
                  style={backdropStyle(film.id, Boolean(film.adult))}
                  data-wall-id={it.key}
                  onClick={() => onSelectFilm(film)}
                  aria-label={film.title + ' abspielen'}
                >
                  <Thumb film={film} className="kfFilmTile__img" />
                  <div className="kfFilmTile__topLeft">
                    {film.adult && <span className="kfFilmTile__badge kfFilmTile__badge--adult">18+</span>}
                    <span className="kfFilmTile__badge">{langBadge}</span>
                  </div>
                  {film.duration && <span className="kfFilmTile__dur">{film.duration}</span>}
                  <div className="kfWallTile__footer">
                    <span className="kfWallTile__name">{film.title}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

      </div>
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
}


/** Stumme Live-Vorschau fuer eingestreute 18+ Livesender. */
export function AdultLiveThumb({ channel, active }: { channel: LiveChannel; active: boolean }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const video = ref.current;
    setReady(false);
    if (!video || !active || !channel.streamUrl) return;
    const onPlaying = () => {
      if (video.readyState >= 2) setReady(true);
    };
    const onWaiting = () => {
      if (video.readyState < 2) setReady(false);
    };
    const capture = () => rememberFrame(channel.id, video);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadeddata', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('timeupdate', capture);
    let hls: Hls | null = null;
    video.muted = true;
    const isApple =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isApple && video.canPlayType('application/vnd.apple.mpegurl') !== '') {
      video.src = channel.streamUrl;
      video.play().catch(() => {});
    } else if (Hls.isSupported()) {
      hls = new Hls({ startLevel: 0, capLevelToPlayerSize: true, maxBufferLength: 6, backBufferLength: 0 });
      hls.autoLevelCapping = 0;
      hls.loadSource(channel.streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
    }
    return () => {
      rememberFrame(channel.id, video, true);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('loadeddata', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('timeupdate', capture);
      if (hls) hls.destroy();
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
    };
  }, [active, channel.streamUrl]);
  return (
    <>
      <ChannelBackdrop channel={channel} />
      {active && <video ref={ref} className={'kfWallTile__video adultMixCard__live' + (ready ? '' : ' kfPreviewPending')} muted playsInline crossOrigin="anonymous" autoPlay preload="auto" />}
      {active && <AdCoverOverlay videoRef={ref} channel={channel} tile fit="cover" />}
    </>
  );
}
