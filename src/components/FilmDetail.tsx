import { useState, useEffect, useRef, useMemo } from 'react';
import {
  FEEDBACK_RATINGS,
  platformName,
  type FeedbackEntry,
  type FeedbackRating,
  type Film,
} from '../model/film';
import type { SeriesGroup } from '../lib/filmUtils';
import Thumb from './Thumb';
import SmartPlayer from './SmartPlayer';

interface FilmDetailProps {
  film: Film;
  otherFilms: Film[];
  feedbackMap: Record<string, FeedbackEntry>;
  watchedIds: string[];
  watchlistIds: string[];
  watched: boolean;
  saved: boolean;
  autoplay: boolean;
  autoStartPlayback: boolean;
  nextFilm: Film | null;
  seriesGroup: SeriesGroup | null;
  notionConfigured: boolean;
  onBack: () => void;
  onSelectFilm: (film: Film, autoStart?: boolean) => void;
  onFeedbackSaved: (entry: FeedbackEntry) => void;
  onToggleWatched: (filmId: string) => void;
  onToggleWatchlist: (filmId: string) => void;
  onToggleAutoplay: () => void;
  onNextFilm: (autoStart?: boolean) => void;
  hiddenForMini?: boolean;
  onMiniChange?: (active: boolean) => void;
  onExpandFromMini?: () => void;
  forceInlineSignal?: number;
  resumeSec?: number;
  onSaveProgress?: (mediaId: string, positionSec: number, durationSec: number) => void;
  onClearProgress?: (mediaId: string) => void;
}

export default function FilmDetail({
  film,
  otherFilms,
  feedbackMap,
  watchedIds,
  watchlistIds,
  watched,
  saved,
  autoplay,
  autoStartPlayback,
  nextFilm,
  seriesGroup,
  notionConfigured,
  onBack,
  onSelectFilm,
  onFeedbackSaved,
  onToggleWatched,
  onToggleWatchlist,
  onToggleAutoplay,
  onNextFilm,
  hiddenForMini = false,
  onMiniChange,
  onExpandFromMini,
  forceInlineSignal = 0,
  resumeSec = 0,
  onSaveProgress,
  onClearProgress,
}: FilmDetailProps) {
  const existing = feedbackMap[film.id];
  const [selectedRating, setSelectedRating] = useState<FeedbackRating | null>(
    existing?.rating ?? null
  );
  const [note, setNote] = useState<string>(existing?.note ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(
    null
  );
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null); void iframeRef;

  useEffect(() => {
    const prev = feedbackMap[film.id];
    setSelectedRating(prev?.rating ?? null);
    setNote(prev?.note ?? '');
    setStatusMsg(null);
    setAutoNextCountdown(null);
  }, [film.id, feedbackMap]);

  const embedUrl = useMemo(() => {
    if (!film.embeddable) return null;
    if (film.platform === 'youtube' && film.videoId) {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const params = new URLSearchParams({
        rel: '0',
        modestbranding: '1',
        playsinline: '1',
        enablejsapi: '1',
      });
      if (origin) params.set('origin', origin);
      if (autoStartPlayback) params.set('autoplay', '1');
      return `https://www.youtube.com/embed/${film.videoId}?${params.toString()}`;
    }
    if (film.embedUrl) {
      return film.embedUrl;
    }
    return null;
  }, [film, autoStartPlayback]);

  // Listen to YouTube IFrame postMessage events for playerState === 0 (ended)
  useEffect(() => {
    if (film.platform !== 'youtube' || !film.embeddable || !autoplay || !nextFilm) {
      return;
    }

    const onMessage = (event: MessageEvent) => {
      if (
        typeof event.origin !== 'string' ||
        (!event.origin.includes('youtube.com') && !event.origin.includes('youtube-nocookie.com'))
      ) {
        return;
      }
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!data || typeof data !== 'object') return;
        const playerState =
          data.event === 'onStateChange'
            ? data.info
            : data.event === 'infoDelivery' && data.info && typeof data.info.playerState === 'number'
            ? data.info.playerState
            : null;
        if (playerState === 0) {
          setAutoNextCountdown((prev) => (prev === null ? 3 : prev));
        }
      } catch {
        // Ignore non-JSON postMessage payloads
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [film.platform, film.embeddable, autoplay, nextFilm]);

  // Countdown timer for Autoplay advance
  useEffect(() => {
    if (autoNextCountdown === null) return;
    if (!autoplay || !nextFilm) {
      setAutoNextCountdown(null);
      return;
    }
    if (autoNextCountdown <= 0) {
      setAutoNextCountdown(null);
      onNextFilm(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoNextCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoNextCountdown, autoplay, nextFilm, onNextFilm]);

  const handleIframeLoad = () => { void handleIframeLoad;
    if (film.platform !== 'youtube' || !iframeRef.current?.contentWindow) return;
    try {
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({ event: 'listening', id: film.id }),
        '*'
      );
      iframeRef.current.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }),
        '*'
      );
    } catch {
      // Ignore cross-origin postMessage errors
    }
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRating) {
      setStatusMsg({ type: 'err', text: 'Bitte wähle zuerst eine Bewertung aus.' });
      return;
    }

    setSubmitting(true);
    setStatusMsg(null);

    const payload = {
      filmId: film.id,
      title: film.title,
      url: film.url,
      rating: selectedRating,
      note: note.trim(),
      genre: film.genre,
      language: film.language,
    };

    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Server-Fehler');
      }

      const savedEntry: FeedbackEntry = {
        ...data.entry,
        notionSynced: Boolean(data.notionSynced),
      };
      onFeedbackSaved(savedEntry);

      if (data.notionSynced) {
        setStatusMsg({
          type: 'ok',
          text: '✓ Gespeichert & direkt mit Notion synchronisiert.',
        });
      } else {
        setStatusMsg({
          type: 'ok',
          text: '✓ Auf Server gespeichert (Notion-Sync bereit, sobald Key hinterlegt).',
        });
      }
    } catch {
      const fallbackEntry: FeedbackEntry = {
        filmId: film.id,
        title: film.title,
        url: film.url,
        rating: selectedRating,
        note: note.trim(),
        genre: film.genre,
        language: film.language,
        date: new Date().toISOString().slice(0, 10),
        createdAt: new Date().toISOString(),
        notionSynced: false,
      };
      onFeedbackSaved(fallbackEntry);
      setStatusMsg({
        type: 'warn',
        text: 'Lokal im Browser gespeichert (Server war gerade nicht erreichbar).',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={`detailPage ${hiddenForMini ? 'kfTabHiddenForMini' : ''}`}>
      <div className="detailPage__topBar">
        <button type="button" className="backBtn" onClick={onBack}>
          ← Alle Filme
        </button>
        <div className="detailPage__topActions">
          <button
            type="button"
            className={`watchlistToggleBtn ${saved ? 'watchlistToggleBtn--active' : ''}`}
            aria-pressed={saved}
            onClick={() => onToggleWatchlist(film.id)}
          >
            {saved ? '🔖 Gemerkt' : '🔖 Merken'}
          </button>
          <button
            type="button"
            className={`watchedToggleBtn ${watched ? 'watchedToggleBtn--active' : ''}`}
            aria-pressed={watched}
            onClick={() => onToggleWatched(film.id)}
          >
            {watched ? '✓ Gesehen' : 'Als gesehen markieren'}
          </button>
          <a
            href={film.url}
            target="_blank"
            rel="noopener noreferrer"
            className="ytExternalBtn"
          >
            Auf {platformName(film.platform)} öffnen ↗
          </a>
        </div>
      </div>

      <div className="detailLayout">
        <div className="detailMain">
          <div className="playerStage playerStage--smart">
            {film.embeddable && film.platform === 'youtube' && film.videoId ? (
              <SmartPlayer
                key={`${film.id}-${autoStartPlayback ? 'auto' : 'manual'}`}
                kind="youtube"
                youtubeId={film.videoId}
                title={film.title}
                autoplay={autoStartPlayback}
                onEnded={() => {
                  if (autoplay && nextFilm) {
                    setAutoNextCountdown(5);
                  }
                }}
                onMiniChange={onMiniChange}
                onExpandFromMini={onExpandFromMini}
                forceInlineSignal={forceInlineSignal}
                mediaId={film.id}
                initialResumeSec={resumeSec}
                onProgress={onSaveProgress}
                onRestart={onClearProgress}
              />
            ) : embedUrl ? (
              <SmartPlayer
                key={`${film.id}-iframe`}
                kind="iframe"
                embedUrl={embedUrl}
                title={film.title}
                onMiniChange={onMiniChange}
                onExpandFromMini={onExpandFromMini}
                forceInlineSignal={forceInlineSignal}
              />
            ) : (
              <div className="nonEmbeddable">
                <Thumb film={film} className="nonEmbeddable__bg" />
                <div className="nonEmbeddable__overlay">
                  <span className="nonEmbeddable__badge">
                    {film.adult ? '18+ · ' : ''}Einbettung auf {platformName(film.platform)} nicht verfügbar
                  </span>
                  <h3>{film.title}</h3>
                  <p>
                    Dieser Titel lässt sich hier nicht direkt einbetten. Du kannst ihn mit
                    einem Klick direkt auf {platformName(film.platform)} ansehen.
                  </p>
                  <a
                    href={film.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="primaryCta"
                  >
                    Direkt auf {platformName(film.platform)} ansehen ↗
                  </a>
                </div>
              </div>
            )}

            {autoNextCountdown !== null && nextFilm && (
              <div className="autoNextOverlay" role="status">
                <div className="autoNextOverlay__text">
                  <span>Nächster Film startet in {autoNextCountdown}s:</span>
                  <strong>{nextFilm.title}</strong>
                </div>
                <div className="autoNextOverlay__actions">
                  <button
                    type="button"
                    className="autoNextOverlay__goBtn"
                    onClick={() => {
                      setAutoNextCountdown(null);
                      onNextFilm(true);
                    }}
                  >
                    Sofort ▶
                  </button>
                  <button
                    type="button"
                    className="autoNextOverlay__cancelBtn"
                    onClick={() => setAutoNextCountdown(null)}
                  >
                    Abbrechen
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Player Control Bar: Autoplay + Nächster Film */}
          <div className="playerControlBar">
            <button
              type="button"
              className={`autoplayToggleBtn ${autoplay ? 'autoplayToggleBtn--active' : ''}`}
              aria-pressed={autoplay}
              onClick={onToggleAutoplay}
              title="Bei YouTube-Videos am Ende automatisch zum nächsten Film wechseln"
            >
              <span className="autoplayDot" aria-hidden="true" />
              Autoplay: {autoplay ? 'Ein' : 'Aus'}
            </button>

            {nextFilm && (
              <button
                type="button"
                className="nextFilmBtn"
                onClick={() => onNextFilm(false)}
                title={`Weiter zu: ${nextFilm.title}`}
              >
                <span className="nextFilmBtn__label">Nächster Film ▶</span>
                <span className="nextFilmBtn__title">{nextFilm.title}</span>
              </button>
            )}
          </div>

          {/* Serien-Folgen-Übersicht */}
          {seriesGroup && seriesGroup.items.length >= 2 && (
            <section className="seriesStrip" aria-label="Folgen dieser Reihe">
              <div className="seriesStrip__header">
                <h2 className="seriesStrip__title">
                  Folgen &amp; Teile: {seriesGroup.seriesName}
                </h2>
                <span className="seriesStrip__count">{seriesGroup.items.length} Teile</span>
              </div>
              <div className="seriesStrip__list">
                {seriesGroup.items.map((item) => {
                  const isCurrent = item.film.id === film.id;
                  const isEpWatched = watchedIds.includes(item.film.id);
                  return (
                    <button
                      key={item.film.id}
                      type="button"
                      className={`seriesChip ${isCurrent ? 'seriesChip--active' : ''} ${
                        isEpWatched ? 'seriesChip--watched' : ''
                      }`}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => {
                        if (!isCurrent) onSelectFilm(item.film, false);
                      }}
                    >
                      <span className="seriesChip__label">
                        {isCurrent ? '▶ ' : isEpWatched ? '✓ ' : ''}
                        {item.label}
                      </span>
                      <span className="seriesChip__meta">{item.film.duration}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="filmInfoCard">
            <div className="filmInfoCard__header">
              <div>
                <div className="filmInfoCard__tags">
                  {film.adult && <span className="adultBadge">18+</span>}
                  <span className="genreTag">{film.genre}</span>
                  <span className="episodesTag">{film.episodes}</span>
                  <span className="durationInline">{film.duration}</span>
                </div>
                <h1 className="filmInfoCard__title">{film.title}</h1>
                <p className="filmInfoCard__creator">
                  {film.creator} · {film.views} Aufrufe · {film.year}
                </p>
              </div>
            </div>

            <p className="filmInfoCard__summary">{film.summary}</p>

            <div className="filmInfoCard__audioInfo">
              <span className="audioInfoLabel">Sprache / Tonspuren:</span>
              <span className="audioInfoValue">{film.language}</span>
            </div>
          </section>

          <section className="feedbackCard" aria-label="Bewertung für KI-Film-Scout">
            <div className="feedbackCard__header">
              <div className="feedbackCard__titleRow">
                <h2>Dein Feedback für KI-Film-Scout</h2>
                <span
                  className={`syncStatusPill ${
                    notionConfigured ? 'syncStatusPill--notion' : 'syncStatusPill--server'
                  }`}
                  title={
                    notionConfigured
                      ? 'Bewertungen werden direkt mit Notion synchronisiert'
                      : 'Bewertungen werden auf dem Server gespeichert (Notion-Key noch nicht hinterlegt)'
                  }
                >
                  {notionConfigured ? '● Notion-Sync aktiv' : '● Server-Sync aktiv'}
                </span>
              </div>
              <p>
                Jede Bewertung trainiert deine zukünftigen Empfehlungen – direkt im Player
                gespeichert und vom Scout auslesbar.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="feedbackForm">
              <div className="ratingButtons" role="radiogroup" aria-label="Bewertung">
                {FEEDBACK_RATINGS.map((r) => {
                  const active = selectedRating === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`ratingChoice ${active ? 'ratingChoice--active' : ''}`}
                      onClick={() => setSelectedRating(r)}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>

              <label className="noteField">
                <span>Kurze Notiz (optional)</span>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Was war stark oder was hat gestört? (z. B. Dialoge, Spannung, Optik, Tempo…)"
                />
              </label>

              <div className="feedbackForm__footer">
                <button
                  type="submit"
                  className="submitFeedbackBtn"
                  disabled={submitting || !selectedRating}
                >
                  {submitting ? 'Speichere…' : 'Feedback speichern'}
                </button>
                {statusMsg && (
                  <span
                    className={`feedbackStatus feedbackStatus--${statusMsg.type}`}
                    role="status"
                  >
                    {statusMsg.text}
                  </span>
                )}
              </div>
            </form>
          </section>
        </div>

        <aside className="detailSidebar" aria-label="Als Nächstes">
          <h3 className="sidebarTitle">Als Nächstes</h3>
          <div className="sidebarList">
            {otherFilms.map((other) => {
              const fb = feedbackMap[other.id];
              const isOtherWatched = watchedIds.includes(other.id);
              const isOtherSaved = watchlistIds.includes(other.id);
              return (
                <button
                  key={other.id}
                  type="button"
                  className={`sidebarItem ${isOtherWatched ? 'sidebarItem--watched' : ''}`}
                  onClick={() => onSelectFilm(other, false)}
                >
                  <div className="sidebarItem__thumbWrap">
                    <Thumb film={other} className="sidebarItem__thumb" />
                    <span className="sidebarItem__duration">{other.duration}</span>
                  </div>
                  <div className="sidebarItem__info">
                    <span className="sidebarItem__title">{other.title}</span>
                    <span className="sidebarItem__meta">
                      {other.creator} · {other.genre}
                    </span>
                    <span className="sidebarItem__tracks">
                      {other.audioTracks.length > 0
                        ? other.audioTracks.join(' / ')
                        : platformName(other.platform)}
                      {isOtherWatched ? ' · ✓' : ''}
                      {isOtherSaved ? ' · 🔖' : ''}
                      {fb ? ` · ${fb.rating.split(' ')[0]}` : ''}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}
