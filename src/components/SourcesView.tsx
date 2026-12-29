import { useSprinklePref } from '../lib/adultMix';
import { useAdCoverPrefs, type AdCoverMode, type AdZoom } from '../lib/adCover';
import { useState } from 'react';
import type { CustomSource } from '../model/film';

interface SourcesViewProps {
  sources: CustomSource[];
  onAddSource: (source: { name: string; url: string; note?: string }) => Promise<void> | void;
  onRemoveSource: (id: string) => Promise<void> | void;
}

interface StarterSource {
  id: string;
  name: string;
  url: string;
  badge: string;
  description: string;
  icon: string;
}

const STARTER_SOURCES: StarterSource[] = [
  {
    id: 'rtve-historia',
    name: 'RTVE Play – Historia de nuestro cine',
    url: 'https://www.rtve.es/play/videos/historia-de-nuestro-cine/',
    badge: '🇪🇸 Klassiker · Kostenlos',
    description: 'Spanische Filmklassiker mit Hintergrund-Einführung, direkt aus der offiziellen RTVE-Mediathek.',
    icon: '🎞️',
  },
  {
    id: 'rtve-cine',
    name: 'RTVE Play – Cine gratis',
    url: 'https://www.rtve.es/play/cine/',
    badge: '🇪🇸 Spielfilme · Kostenlos',
    description: 'Aktuelle & klassische spanische Spielfilme frei im Browser abspielbar.',
    icon: '🎬',
  },
  {
    id: 'archive-es',
    name: 'Internet Archive – Spanische Klassiker',
    url: 'https://archive.org/details/movies?and%5B%5D=languageSorter%3A%22Spanish%22',
    badge: '🌍 Archiv · Frei',
    description: 'Offenes Filmarchiv mit hunderten spanischsprachigen Filmen und Klassikern ohne Login.',
    icon: '🏛️',
  },
  {
    id: 'tivify-free',
    name: 'DMAX Live (Tivify Free)',
    url: 'https://tivify.tv/inicio',
    badge: '📺 Live-TV · ES',
    description: 'Kostenloses spanisches Free-TV inkl. DMAX España Live-Stream im Browser (Gratis-Account).',
    icon: '📺',
  },
  {
    id: 'tivify-ios',
    name: 'Tivify iPhone-App (mit iOS-PiP)',
    url: 'https://apps.apple.com/es/app/tivify-tv/id1517127957',
    badge: '📱 iOS App · Gratis',
    description: 'Offizielle Tivify-App fürs iPhone – ideal für DMAX Live mit nativem iOS Bild-im-Bild.',
    icon: '📱',
  },
];

export default function SourcesView({
  sources,
  onAddSource,
  onRemoveSource,
}: SourcesViewProps) {
  const [sprinkleOn, setSprinkleOn] = useSprinklePref();
  const [adPrefs, setAdPrefs] = useAdCoverPrefs();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanName = name.trim();
    let cleanUrl = url.trim();
    if (!cleanName) {
      setError('Bitte gib einen Namen ein.');
      return;
    }
    if (!cleanUrl) {
      setError('Bitte gib eine URL ein.');
      return;
    }
    if (!/^(https?:\/\/|tg:\/\/)/i.test(cleanUrl)) {
      cleanUrl = 'https://' + cleanUrl;
    }
    try {
      new URL(cleanUrl);
    } catch {
      setError('Das sieht nicht nach einer gültigen URL aus.');
      return;
    }

    setSaving(true);
    try {
      await onAddSource({
        name: cleanName,
        url: cleanUrl,
        note: note.trim() || undefined,
      });
      setName('');
      setUrl('');
      setNote('');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="sourcesView" aria-label="Quellen & Schnellzugriffe">
      <div className="sourcesSection">
        <div className="sourcesSection__head">
          <h2 className="sourcesSection__title">🎞️ Spanische Klassiker &amp; Mediatheken</h2>
          <p className="sourcesSection__sub">
            Direkte Schnellzugriffe auf kostenlose Filmarchive, Klassiker &amp; spanisches Free-TV.
          </p>
        </div>

        <div className="sourcesGrid">
          {STARTER_SOURCES.map((item) => (
            <a
              key={item.id}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="sourceCard"
            >
              <div className="sourceCard__top">
                <span className="sourceCard__icon" aria-hidden="true">{item.icon}</span>
                <span className="sourceCard__badge">{item.badge}</span>
              </div>
              <h3 className="sourceCard__title">{item.name}</h3>
              <p className="sourceCard__desc">{item.description}</p>
              <span className="sourceCard__cta">Öffnen ↗</span>
            </a>
          ))}
        </div>
      </div>

      <div className="sourcesSection">
        <div className="sourcesSection__head">
          <h2 className="sourcesSection__title">🔗 Meine eigenen Quellen</h2>
          <p className="sourcesSection__sub">
            Speichere deine eigenen Schnellzugriffe (z. B. Telegram-Kanäle, Film-Seiten oder Mediatheken).
          </p>
        </div>

        <form className="sourceForm" onSubmit={handleSubmit}>
          <div className="sourceForm__row">
            <input
              type="text"
              className="sourceForm__input"
              placeholder="Name (z. B. Mein Telegram-Filmkanal)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              aria-label="Quellen-Name"
            />
            <input
              type="text"
              className="sourceForm__input"
              placeholder="https://... oder t.me/..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              maxLength={500}
              aria-label="Quellen-URL"
            />
          </div>
          <div className="sourceForm__row sourceForm__row--bottom">
            <input
              type="text"
              className="sourceForm__input"
              placeholder="Kurze Notiz (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={160}
              aria-label="Notiz (optional)"
            />
            <button type="submit" className="sourceForm__submit" disabled={saving}>
              {saving ? '⏳ Speichere…' : '＋ Eigene Quelle hinzufügen'}
            </button>
          </div>
          {error && <p className="sourceForm__error">{error}</p>}
        </form>

        {sources.length === 0 ? (
          <div className="sourcesEmpty">
            Noch keine eigenen Quellen gespeichert. Füge oben einfach deine Lieblings-Links hinzu.
          </div>
        ) : (
          <div className="customSourcesList">
            {sources.map((src) => (
              <div key={src.id} className="customSourceItem">
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="customSourceItem__link"
                >
                  <span className="customSourceItem__name">{src.name}</span>
                  <span className="customSourceItem__url">{src.url}</span>
                  {src.note && <span className="customSourceItem__note">{src.note}</span>}
                </a>
                <button
                  type="button"
                  className="customSourceItem__del"
                  onClick={() => onRemoveSource(src.id)}
                  aria-label={`${src.name} entfernen`}
                  title="Quelle entfernen"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="sourcesSprinkleRow">
        <span>🔞 18+ Livesender einstreuen (normale Kacheln &amp; Filme)</span>
        <button
          type="button"
          role="switch"
          aria-checked={sprinkleOn}
          className={`kfSprinkleToggle ${sprinkleOn ? 'kfSprinkleToggle--on' : ''}`}
          onClick={() => setSprinkleOn(!sprinkleOn)}
        >
          {sprinkleOn ? 'An' : 'Aus'}
        </button>
      </div>
      <div className="sourcesSprinkleRow sourcesAdCoverRow">
        <span>🔞 Werbung abdecken (Sender mit eingebrannter Werbung)</span>
        <div className="sourcesAdCoverBtns" role="radiogroup" aria-label="Werbung abdecken">
          {(['kombi', 'blur', 'mirror', 'off'] as AdCoverMode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={adPrefs.mode === m}
              className={'sourcesAdCoverBtn' + (adPrefs.mode === m ? ' sourcesAdCoverBtn--on' : '')}
              onClick={() => setAdPrefs({ mode: m })}
            >
              {m === 'off' ? 'Aus' : m === 'kombi' ? 'Kombi' : m === 'blur' ? 'Unschärfe' : 'Spiegel'}
            </button>
          ))}
        </div>
      </div>
      <div className="sourcesSprinkleRow sourcesAdCoverRow">
        <span>🔍 Leichter Zoom (gleiche Sender)</span>
        <div className="sourcesAdCoverBtns" role="radiogroup" aria-label="Leichter Zoom">
          {([0, 8, 15] as AdZoom[]).map((z) => (
            <button
              key={z}
              type="button"
              role="radio"
              aria-checked={adPrefs.zoom === z}
              className={'sourcesAdCoverBtn' + (adPrefs.zoom === z ? ' sourcesAdCoverBtn--on' : '')}
              onClick={() => setAdPrefs({ zoom: z })}
            >
              {z === 0 ? 'Aus' : z + ' %'}
            </button>
          ))}
        </div>
      </div>
      <footer className="sourcesVersionFooter" aria-label="App-Version">
        KinoFlow · v30
      </footer>
    </section>
  );
}
