import { useState, useEffect } from 'react';
import { FEEDBACK_RATINGS } from '../model/film';
import { platformName } from '../model/film';
import type { FeedbackEntry, FeedbackRating, Film } from '../model/film';
import Thumb from './Thumb';

interface FilmDetailProps {
  film: Film;
  otherFilms: Film[];
  existingFeedback?: FeedbackEntry;
  feedbackMap: Record<string, FeedbackEntry>;
  watched: boolean;
  onToggleWatched: (filmId: string) => void;
  onBack: () => void;
  onSelectFilm: (film: Film) => void;
  onFeedbackSaved: (entry: FeedbackEntry) => void;
}

function getEmbedUrl(film: Film): string | null {
  if (!film.embeddable) return null;
  if (film.platform === 'youtube' && film.videoId) {
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(film.videoId)}?rel=0&modestbranding=1&playsinline=1`;
  }
  if (film.platform === 'vimeo' && film.videoId) {
    return `https://player.vimeo.com/video/${encodeURIComponent(film.videoId)}?dnt=1`;
  }
  if (film.embedUrl && film.embedUrl.startsWith('https://')) {
    return film.embedUrl;
  }
  return null;
}

export default function FilmDetail({
  film,
  otherFilms,
  existingFeedback,
  feedbackMap,
  watched,
  onToggleWatched,
  onBack,
  onSelectFilm,
  onFeedbackSaved,
}: FilmDetailProps) {
  const [selectedRating, setSelectedRating] = useState<FeedbackRating | null>(
    existingFeedback?.rating ?? null
  );
  const [note, setNote] = useState<string>(existingFeedback?.note ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    setSelectedRating(existingFeedback?.rating ?? null);
    setNote(existingFeedback?.note ?? '');
    setStatusMsg(null);
  }, [film.id, existingFeedback?.rating, existingFeedback?.note]);

  const embedUrl = getEmbedUrl(film);
  const hasDeOrEs = film.audioTracks.includes('DE') || film.audioTracks.includes('ES');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRating) {
      setStatusMsg({ type: 'error', text: 'Bitte wähle zuerst eine Bewertung aus.' });
      return;
    }

    setSubmitting(true);
    setStatusMsg(null);

    const languageLabel =
      film.audioTracks.length > 0
        ? `${film.language} (${film.audioTracks.join('/')})`
        : film.language;

    const payload = {
      filmId: film.id,
      title: film.title,
      url: film.url,
      rating: selectedRating,
      note: note.trim(),
      genre: film.genre,
      language: languageLabel,
    };

    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Server-Fehler beim Speichern.');
      }

      const savedEntry: FeedbackEntry = {
        ...data.entry,
        notionSynced: Boolean(data.notionSynced),
      };
      onFeedbackSaved(savedEntry);

      setStatusMsg({
        type: 'success',
        text: data.notionSynced
          ? 'Gespeichert & direkt mit Notion synchronisiert!'
          : 'Gespeichert! (Auf dem Server & lokal im Browser gesichert.)',
      });
    } catch (err) {
      const fallbackEntry: FeedbackEntry = {
        ...payload,
        date: new Date().toISOString().slice(0, 10),
        createdAt: new Date().toISOString(),
        notionSynced: false,
      };
      onFeedbackSaved(fallbackEntry);
      setStatusMsg({
        type: 'error',
        text:
          err instanceof Error
            ? `Lokal gespeichert, aber Server nicht erreichbar: ${err.message}`
            : 'Lokal gespeichert, aber Server nicht erreichbar.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="detailPage">
      <div className="detailPage__topBar">
        <button type="button" className="backBtn" onClick={onBack}>
          ← Alle Filme
        </button>
        <div className="detailPage__topActions">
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
          <div className="playerStage">
            {embedUrl ? (
              <iframe
                key={film.id}
                src={embedUrl}
                title={film.title}
                className="playerIframe"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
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
          </div>

          <section className="filmInfoCard">
            <div className="filmInfoCard__header">
              <div>
                <h1 className="filmInfoCard__title">{film.title}</h1>
                <p className="filmInfoCard__sub">
                  {film.creator} · {film.views} Aufrufe · {film.year}
                </p>
              </div>
              <a
                href={film.url}
                target="_blank"
                rel="noopener noreferrer"
                className="ytSecondaryLink"
              >
                Auf {platformName(film.platform)} öffnen ↗
              </a>
            </div>

            <div className="filmInfoCard__pills">
              <span className="metaPill metaPill--genre">{film.genre}</span>
              <span className="metaPill">⏱ {film.duration}</span>
              <span className="metaPill">🎬 {film.episodes}</span>
              {film.adult && <span className="metaPill metaPill--adult">18+</span>}
              {film.audioTracks.length > 0 && (
                <span className="metaPill">🔊 Tonspuren: {film.audioTracks.join(' / ')}</span>
              )}
              {film.platform !== 'youtube' && (
                <span className="metaPill">▶ {platformName(film.platform)}</span>
              )}
            </div>

            <p className="filmInfoCard__summary">{film.summary}</p>

            {hasDeOrEs && (
              <p className="audioTip">
                💡 Tipp für deutsche/spanische Tonspur: Im Player aufs Zahnrad-Symbol →{' '}
                <strong>Audiotrack</strong> tippen (oder direkt über „Auf YouTube öffnen“ in der
                YouTube-App wechseln).
              </p>
            )}
          </section>

          <section className="feedbackCard" aria-labelledby="feedback-heading">
            <div className="feedbackCard__head">
              <h2 id="feedback-heading">Wie fandest du den Film?</h2>
              <p>Dein Feedback trainiert den KI-Film-Scout für die nächste Film-Auswahl.</p>
            </div>

            <form onSubmit={handleSubmit} className="feedbackForm">
              <div className="ratingButtons" role="radiogroup" aria-label="Bewertung">
                {FEEDBACK_RATINGS.map((rating) => {
                  const active = selectedRating === rating;
                  return (
                    <button
                      key={rating}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`ratingBtn ${active ? 'ratingBtn--active' : ''} ${
                        rating === '🔥 Wie Planet 9' ? 'ratingBtn--fire' : ''
                      }`}
                      onClick={() => setSelectedRating(rating)}
                    >
                      {rating}
                    </button>
                  );
                })}
              </div>

              <label className="noteLabel">
                <span>Kurze Notiz (optional)</span>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="z. B. Mehr davon, super Kamera & Story – oder zu kurz / zu wenig Handlung…"
                  className="noteInput"
                  maxLength={1000}
                />
              </label>

              <div className="feedbackForm__actions">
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

        <aside className="detailSidebar" aria-label="Weitere Filme">
          <h3 className="sidebarTitle">Weitere Filme</h3>
          <div className="sidebarList">
            {otherFilms.map((other) => {
              const fb = feedbackMap[other.id];
              return (
                <button
                  key={other.id}
                  type="button"
                  className="sidebarItem"
                  onClick={() => onSelectFilm(other)}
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
                      {other.audioTracks.length > 0 ? other.audioTracks.join(' / ') : platformName(other.platform)}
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
