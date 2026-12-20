import { useState } from 'react';
import type { PinScope } from '../model/film';

interface PinModalProps {
  mode: 'settings' | 'unlock' | 'fullblock';
  pinConfigured: boolean;
  pinScope: PinScope;
  unlockReason?: string;
  canInstallPwa?: boolean;
  isStandalone?: boolean;
  onInstallPwa?: () => void;
  onClose?: () => void;
  onConfigured: (next: { pinConfigured: boolean; pinScope: PinScope; token?: string }) => void;
  onUnlocked: (token: string) => void;
}

const SCOPE_OPTIONS: { id: PinScope; title: string; desc: string }[] = [
  { id: 'off', title: 'Aus', desc: 'Kein PIN-Schutz aktiv (Standard).' },
  {
    id: 'adult',
    title: 'Nur 18+ schützen',
    desc: 'Fragt die PIN erst beim Einschalten des 18+-Bereichs ab.',
  },
  {
    id: 'all',
    title: 'Ganzen Player schützen',
    desc: 'Sperrt den gesamten Player beim Öffnen mit deiner PIN.',
  },
];

export default function PinModal({
  mode,
  pinConfigured,
  pinScope,
  unlockReason,
  canInstallPwa,
  isStandalone,
  onInstallPwa,
  onClose,
  onConfigured,
  onUnlocked,
}: PinModalProps) {
  const [targetScope, setTargetScope] = useState<PinScope>(pinScope);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [unlockPin, setUnlockPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function handleUnlockSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!unlockPin.trim()) {
      setError('Bitte PIN eingeben.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/pin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: unlockPin.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        setError(data.error || 'Falsche PIN.');
        return;
      }
      onUnlocked(data.token || 'unlocked');
    } catch {
      setError('Verbindung zum Server fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSettingsSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch('/api/pin/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: targetScope,
          currentPin: currentPin.trim() || undefined,
          newPin: newPin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'PIN konnte nicht gespeichert werden.');
        return;
      }
      onConfigured({
        pinConfigured: Boolean(data.pinConfigured),
        pinScope: data.pinScope || 'off',
        token: data.token,
      });
      setCurrentPin('');
      setNewPin('');
      setSuccessMsg(
        data.pinScope === 'off'
          ? 'PIN-Schutz wurde deaktiviert.'
          : data.pinScope === 'adult'
          ? 'PIN-Schutz für 18+ ist aktiv.'
          : 'PIN-Schutz für den gesamten Player ist aktiv.'
      );
    } catch {
      setError('Verbindung zum Server fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'unlock' || mode === 'fullblock') {
    return (
      <div
        className={`modalBackdrop ${mode === 'fullblock' ? 'modalBackdrop--full' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="PIN eingeben"
      >
        <div className="modalCard modalCard--compact">
          <div className="modalHeader">
            <h2>🔒 {mode === 'fullblock' ? 'KI-Film-Scout Player' : 'PIN erforderlich'}</h2>
            {mode !== 'fullblock' && onClose && (
              <button type="button" className="modalCloseBtn" onClick={onClose} aria-label="Schließen">
                ✕
              </button>
            )}
          </div>
          <p className="modalDesc">
            {unlockReason ||
              (mode === 'fullblock'
                ? 'Bitte gib deine PIN ein, um den Player zu entsperren.'
                : 'Gib deine PIN ein, um den 18+-Bereich für diese Sitzung freizuschalten.')}
          </p>
          <form onSubmit={handleUnlockSubmit} className="pinForm">
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={8}
              autoFocus
              value={unlockPin}
              onChange={(e) => setUnlockPin(e.target.value.replace(/\D/g, ''))}
              placeholder="PIN (4–8 Ziffern)"
              className="pinInput"
              aria-label="PIN"
            />
            {error && <p className="pinError">{error}</p>}
            <div className="modalActions">
              {mode !== 'fullblock' && onClose && (
                <button type="button" className="secondaryBtn" onClick={onClose}>
                  Abbrechen
                </button>
              )}
              <button type="submit" className="primaryCta" disabled={busy || unlockPin.length < 4}>
                {busy ? 'Prüfe…' : 'Entsperren'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="modalBackdrop" role="dialog" aria-modal="true" aria-label="PIN-Schutz & Handy-App">
      <div className="modalCard">
        <div className="modalHeader">
          <h2>🔒 PIN-Schutz &amp; App</h2>
          {onClose && (
            <button type="button" className="modalCloseBtn" onClick={onClose} aria-label="Schließen">
              ✕
            </button>
          )}
        </div>

        <p className="modalDesc">
          Schütze optional den 18+-Bereich oder den gesamten Player mit einer 4- bis 8-stelligen
          PIN. Gespeichert wird nur ein verschlüsselter Hash.
        </p>

        <form onSubmit={handleSettingsSubmit} className="pinForm">
          <div className="scopeOptions" role="radiogroup" aria-label="Schutz-Modus">
            {SCOPE_OPTIONS.map((opt) => (
              <label
                key={opt.id}
                className={`scopeOption ${targetScope === opt.id ? 'scopeOption--active' : ''}`}
              >
                <input
                  type="radio"
                  name="pinScope"
                  value={opt.id}
                  checked={targetScope === opt.id}
                  onChange={() => {
                    setTargetScope(opt.id);
                    setError(null);
                    setSuccessMsg(null);
                  }}
                />
                <div>
                  <strong>{opt.title}</strong>
                  <span>{opt.desc}</span>
                </div>
              </label>
            ))}
          </div>

          {pinConfigured && (
            <label className="pinFieldLabel">
              <span>Aktuelle PIN (zur Bestätigung)</span>
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={8}
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
                placeholder="Aktuelle PIN eingeben"
                className="pinInput"
              />
            </label>
          )}

          {targetScope !== 'off' && (
            <label className="pinFieldLabel">
              <span>
                {pinConfigured
                  ? 'Neue PIN (optional – leer lassen, um bisherige PIN zu behalten)'
                  : 'Neue PIN (4–8 Ziffern)'}
              </span>
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={8}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                placeholder="z. B. 1234"
                className="pinInput"
              />
            </label>
          )}

          {error && <p className="pinError">{error}</p>}
          {successMsg && <p className="pinSuccess">{successMsg}</p>}

          <div className="modalActions">
            {onClose && (
              <button type="button" className="secondaryBtn" onClick={onClose}>
                Schließen
              </button>
            )}
            <button type="submit" className="primaryCta" disabled={busy}>
              {busy ? 'Speichere…' : 'Speichern'}
            </button>
          </div>
        </form>

        <div className="pwaBox">
          <h3>📲 Als Handy-App installieren (PWA)</h3>
          {isStandalone ? (
            <p className="pwaBox__desc">Du nutzt den Player bereits im App-Modus.</p>
          ) : canInstallPwa && onInstallPwa ? (
            <div className="pwaBox__row">
              <p className="pwaBox__desc">
                Installiere den Player direkt auf deinem Homescreen – ohne Browserleiste.
              </p>
              <button type="button" className="pwaInstallBtn" onClick={onInstallPwa}>
                📲 App installieren
              </button>
            </div>
          ) : (
            <p className="pwaBox__desc">
              <strong>iPhone / iPad (Safari):</strong> Auf <em>Teilen</em> tippen →{' '}
              <em>Zum Home-Bildschirm</em>.
              <br />
              <strong>Android (Chrome):</strong> Menü (⋮) → <em>App installieren</em> oder{' '}
              <em>Zum Startbildschirm hinzufügen</em>.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
