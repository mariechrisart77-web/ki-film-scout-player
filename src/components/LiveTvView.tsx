import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DMAX_YOUTUBE_EPISODES,
  type AlertChannel,
  type ChannelCountry,
  type DmaxEpgResponse,
  type DmaxYoutubeEpisode,
  type LiveChannel,
  type LiveChannelsResponse,
  type LiveScanResponse,
  type ProgramAlert,
} from '../model/liveTv';
import {
  fetchLiveTvScan,
  fetchServerAlerts,
  loadCachedScanResult,
  hasBeenNotified,
  hasLocalAlertsTouched,
  loadBrowserNotifyPref,
  loadCustomM3uChannels,
  loadLocalAlerts,
  markAsNotified,
  parseM3uText,
  postAlertAction,
  saveBrowserNotifyPref,
  saveCustomM3uChannels,
  saveLocalAlerts,
} from '../lib/liveTvStore';
import HlsPlayer from './HlsPlayer';

type CountryFilter = 'ALL' | ChannelCountry;

interface LiveTvViewProps {
  onStartZapping?: (mix?: 'all' | 'live-tv') => void;
}

export default function LiveTvView({ onStartZapping }: LiveTvViewProps) {
  // EPG state
  const [epg, setEpg] = useState<DmaxEpgResponse | null>(null);
  const [epgLoading, setEpgLoading] = useState(true);
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);

  // Alerts state
  const [alerts, setAlerts] = useState<ProgramAlert[]>(() => loadLocalAlerts() ?? []);
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [newKeyword, setNewKeyword] = useState('');
  const [newChannel, setNewChannel] = useState<AlertChannel>('DMAX España');
  const [alertBusy, setAlertBusy] = useState(false);
  const [alertStatusMsg, setAlertStatusMsg] = useState<string | null>(null);

  // Browser notification state
  const [browserNotify, setBrowserNotify] = useState<boolean>(() => loadBrowserNotifyPref());

  // Live Channel Scan state
  const [scanResult, setScanResult] = useState<LiveScanResponse | null>(() =>
    loadCachedScanResult()
  );
  const [scanBusy, setScanBusy] = useState(false);

  const handleRunChannelScan = useCallback(async () => {
    setScanBusy(true);
    try {
      const res = await fetchLiveTvScan(true);
      if (res && res.ok) {
        setScanResult(res);
      }
    } finally {
      setScanBusy(false);
    }
  }, []);
  const [notifyPermission, setNotifyPermission] = useState<NotificationPermission | 'unsupported'>(
    () =>
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported'
  );

  // DMAX YouTube episode inline player
  const [activeEpisode, setActiveEpisode] = useState<DmaxYoutubeEpisode | null>(null);

  // Live-TV channels state
  const [channels, setChannels] = useState<LiveChannel[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [channelsError, setChannelsError] = useState<string | null>(null);
  const [countryFilter, setCountryFilter] = useState<CountryFilter>('ALL');
  const [channelSearch, setChannelSearch] = useState('');
  const [activeChannel, setActiveChannel] = useState<LiveChannel | null>(null);

  // Custom M3U import state
  const [customChannels, setCustomChannels] = useState<LiveChannel[]>(() =>
    loadCustomM3uChannels()
  );
  const [m3uOpen, setM3uOpen] = useState(false);
  const [m3uUrl, setM3uUrl] = useState('');
  const [m3uRaw, setM3uRaw] = useState('');
  const [m3uBusy, setM3uBusy] = useState(false);
  const [m3uFeedback, setM3uFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playerTopRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<HTMLDivElement | null>(null);

  const fireBrowserNotifications = useCallback((data: DmaxEpgResponse) => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    ) {
      return;
    }
    for (const match of data.matchedAlertsNow || []) {
      const dedupKey = `${match.alertId || match.keyword}-${match.start}`;
      if (hasBeenNotified(dedupKey)) continue;
      markAsNotified(dedupKey);
      const prefix = match.status === 'live' ? '🔴 JETZT LIVE auf DMAX' : '⏰ Gleich auf DMAX';
      try {
        new Notification(`${prefix}: ${match.title}`, {
          body: `${match.startLocal}–${match.endLocal} Uhr (Europe/Madrid) · Treffer: ${match.keyword}`,
          tag: dedupKey,
        });
      } catch {
        // ignore notification errors on mobile browsers without SW notification support
      }
    }
  }, []);

  const fetchEpg = useCallback(
    async (triggerNotifications = false) => {
      setEpgLoading(true);
      try {
        const res = await fetch('/api/live-tv/dmax-epg', { cache: 'no-store' });
        const data = (await res.json()) as DmaxEpgResponse;
        setEpg(data);
        if (triggerNotifications && browserNotify && data.ok) {
          fireBrowserNotifications(data);
        }
      } catch {
        setEpg({
          ok: false,
          source: 'tdtchannels',
          updatedAt: new Date().toISOString(),
          current: null,
          next: null,
          upcoming: [],
          matchedAlertsNow: [],
          fallbackUrl: 'https://dmax.marca.com/programacion',
          error: 'EPG konnte nicht geladen werden.',
        });
      } finally {
        setEpgLoading(false);
      }
    },
    [browserNotify, fireBrowserNotifications]
  );

  // Load alerts & sync with server
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setAlertsLoading(true);
      const serverData = await fetchServerAlerts();
      if (cancelled) return;
      const local = loadLocalAlerts();
      if (serverData && Array.isArray(serverData.alerts)) {
        // If user edited alerts locally and server restarted to defaults, re-sync local
        if (local && hasLocalAlertsTouched() && serverData.alerts.length === 7) {
          const sameIds =
            local.length === serverData.alerts.length &&
            local.every((a, idx) => a.id === serverData.alerts[idx]?.id && a.enabled === serverData.alerts[idx]?.enabled);
          if (!sameIds) {
            const synced = await postAlertAction({ action: 'sync', alerts: local });
            if (!cancelled && synced) {
              setAlerts(synced.alerts);
              saveLocalAlerts(synced.alerts, true);
              setAlertsLoading(false);
              return;
            }
          }
        }
        setAlerts(serverData.alerts);
        saveLocalAlerts(serverData.alerts, false);
      }
      setAlertsLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load EPG on mount and every 5 minutes
  useEffect(() => {
    fetchEpg(browserNotify);
    const interval = window.setInterval(() => {
      fetchEpg(browserNotify);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [fetchEpg, browserNotify]);

  // Load Live-TV channels
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setChannelsLoading(true);
      setChannelsError(null);
      try {
        const res = await fetch('/api/live-tv/channels');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as LiveChannelsResponse;
        if (!cancelled) {
          setChannels(Array.isArray(data.channels) ? data.channels : []);
          if (!data.ok && data.error) setChannelsError(data.error);
        }
      } catch (err) {
        if (!cancelled) {
          setChannelsError(
            err instanceof Error ? err.message : 'Senderliste konnte nicht geladen werden.'
          );
        }
      } finally {
        if (!cancelled) setChannelsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAddAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const kw = newKeyword.trim();
    if (!kw || alertBusy) return;
    setAlertBusy(true);
    setAlertStatusMsg(null);
    const res = await postAlertAction({ action: 'add', keyword: kw, channel: newChannel });
    if (res && Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
      saveLocalAlerts(res.alerts, true);
      setNewKeyword('');
      setAlertStatusMsg(`„${kw}“ hinzugefügt.`);
      fetchEpg(false);
    } else {
      setAlertStatusMsg('Konnte nicht gespeichert werden.');
    }
    setAlertBusy(false);
  };

  const handleToggleAlert = async (alert: ProgramAlert) => {
    if (alertBusy) return;
    const nextEnabled = !alert.enabled;
    const optimistic = alerts.map((a) => (a.id === alert.id ? { ...a, enabled: nextEnabled } : a));
    setAlerts(optimistic);
    saveLocalAlerts(optimistic, true);
    const res = await postAlertAction({ action: 'toggle', id: alert.id, enabled: nextEnabled });
    if (res && Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
      saveLocalAlerts(res.alerts, true);
      fetchEpg(false);
    }
  };

  const handleRemoveAlert = async (alert: ProgramAlert) => {
    if (alertBusy) return;
    const optimistic = alerts.filter((a) => a.id !== alert.id);
    setAlerts(optimistic);
    saveLocalAlerts(optimistic, true);
    const res = await postAlertAction({ action: 'remove', id: alert.id });
    if (res && Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
      saveLocalAlerts(res.alerts, true);
      setAlertStatusMsg(`„${alert.keyword}“ aus den Benachrichtigungen entfernt.`);
      fetchEpg(false);
    }
  };

  const handleResetDefaultAlerts = async () => {
    if (alertBusy) return;
    setAlertBusy(true);
    const res = await postAlertAction({ action: 'reset-defaults' });
    if (res && Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
      saveLocalAlerts(res.alerts, true);
      setAlertStatusMsg('Standard-Reihen (DMAX Fuerzas de Seguridad) wiederhergestellt.');
      fetchEpg(false);
    }
    setAlertBusy(false);
  };

  const handleToggleBrowserNotify = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setAlertStatusMsg('Dein Browser unterstützt keine direkten Web-Benachrichtigungen.');
      return;
    }
    if (browserNotify) {
      setBrowserNotify(false);
      saveBrowserNotifyPref(false);
      setAlertStatusMsg('Browser-Hinweise pausiert.');
      return;
    }
    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
      setNotifyPermission(perm);
    }
    if (perm === 'granted') {
      setBrowserNotify(true);
      saveBrowserNotifyPref(true);
      setAlertStatusMsg('Browser-Hinweise aktiviert (prüft alle 5 Minuten, solange die App offen ist).');
      if (epg?.ok) fireBrowserNotifications(epg);
    } else {
      setAlertStatusMsg('Browser-Benachrichtigungen wurden im Browser blockiert.');
    }
  };

  // M3U import handlers
  const applyImportedM3u = (text: string, sourceLabel: string) => {
    const parsed = parseM3uText(text);
    if (!parsed.length) {
      setM3uFeedback({
        type: 'err',
        text: 'Keine spielbaren http(s)-Streams in dieser M3U-Playlist gefunden.',
      });
      return;
    }
    const merged = [...customChannels];
    const existingUrls = new Set(merged.map((c) => c.streamUrl));
    let added = 0;
    for (const ch of parsed) {
      if (!existingUrls.has(ch.streamUrl)) {
        merged.push(ch);
        existingUrls.add(ch.streamUrl);
        added++;
      }
    }
    setCustomChannels(merged);
    saveCustomM3uChannels(merged);
    setCountryFilter('CUSTOM');
    setM3uFeedback({
      type: 'ok',
      text: `${added} Sender aus ${sourceLabel} importiert (gesamt ${merged.length} eigene Sender).`,
    });
  };

  const handleImportM3uUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = m3uUrl.trim();
    if (!url || m3uBusy) return;
    setM3uBusy(true);
    setM3uFeedback(null);
    try {
      const res = await fetch('/api/live-tv/fetch-m3u', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setM3uFeedback({ type: 'err', text: data.error || 'Playlist konnte nicht geladen werden.' });
      } else {
        applyImportedM3u(data.content || '', 'URL');
        setM3uUrl('');
      }
    } catch {
      setM3uFeedback({ type: 'err', text: 'Netzwerkfehler beim Laden der M3U-URL.' });
    } finally {
      setM3uBusy(false);
    }
  };

  const handleImportM3uText = () => {
    if (!m3uRaw.trim()) return;
    applyImportedM3u(m3uRaw, 'Text');
    setM3uRaw('');
  };

  const handleM3uFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      applyImportedM3u(text, file.name);
    } catch {
      setM3uFeedback({ type: 'err', text: 'Datei konnte nicht gelesen werden.' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleClearCustomM3u = () => {
    setCustomChannels([]);
    saveCustomM3uChannels([]);
    if (activeChannel?.country === 'CUSTOM') setActiveChannel(null);
    setM3uFeedback({ type: 'ok', text: 'Eigene M3U-Liste geleert.' });
  };

  const allChannels = useMemo(() => [...channels, ...customChannels], [channels, customChannels]);

  const counts = useMemo(
    () => ({
      ALL: allChannels.length,
      ES: channels.filter((c) => c.country === 'ES').length,
      DE: channels.filter((c) => c.country === 'DE').length,
      CUSTOM: customChannels.length,
    }),
    [allChannels.length, channels, customChannels.length]
  );

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    return allChannels.filter((ch) => {
      if (countryFilter !== 'ALL' && ch.country !== countryFilter) return false;
      if (!q) return true;
      return (
        ch.name.toLowerCase().includes(q) ||
        ch.category.toLowerCase().includes(q) ||
        ch.source.toLowerCase().includes(q)
      );
    });
  }, [allChannels, countryFilter, channelSearch]);

  const activeAlertsCount = alerts.filter((a) => a.enabled).length;
  const upcomingToShow = showAllUpcoming
    ? epg?.upcoming ?? []
    : (epg?.upcoming ?? []).slice(0, 8);
  const matchedUpcomingCount = (epg?.upcoming ?? []).filter((ev) => Boolean(ev.matchedAlert)).length;

  const handleSelectChannel = (ch: LiveChannel) => {
    setActiveChannel(ch);
    window.setTimeout(() => {
      playerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const handleSelectEpisode = (ep: DmaxYoutubeEpisode) => {
    setActiveEpisode(ep);
    window.setTimeout(() => {
      ytPlayerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 40);
  };

  return (
    <div className="liveTvPage">
      {/* 1. DMAX España Highlight + Live-EPG */}
      <section className="dmaxHeroCard" aria-label="DMAX España Live & Programm">
        <div className="dmaxHeroCard__top">
          <div className="dmaxHeroCard__brand">
            <span className="dmaxLogoBadge">DMAX</span>
            <div>
              <h1 className="dmaxHeroCard__title">DMAX España · Live &amp; Programm</h1>
              <p className="dmaxHeroCard__sub">
                Offizielles spanisches Free-TV ohne Login · 091, Seprona, Control de Fronteras &amp; Carreteras
              </p>
            </div>
          </div>

          <div className="dmaxHeroCard__ctas">
            <a
              href="https://dmax.marca.com/en-directo"
              target="_blank"
              rel="noopener noreferrer"
              className="primaryCta"
            >
              ▶ DMAX En Directo ↗
            </a>
            <a
              href="https://dmax.marca.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="liveSecondaryBtn"
            >
              📚 DMAX Mediathek ↗
            </a>
            <button
              type="button"
              className="liveSecondaryBtn"
              onClick={() => fetchEpg(browserNotify)}
              disabled={epgLoading}
              title="DMAX-Programm jetzt neu laden"
            >
              {epgLoading ? '⏳ EPG…' : '🔄 EPG'}
            </button>
          </div>
        </div>

        {/* Live Alert Banner if something matched right now or within 15 min */}
        {epg?.matchedAlertsNow && epg.matchedAlertsNow.length > 0 && (
          <div className="dmaxAlertBanner" role="status">
            {epg.matchedAlertsNow.map((m) => (
              <div key={`${m.alertId}-${m.start}`} className="dmaxAlertBanner__row">
                <span className="dmaxAlertBanner__pill">
                  {m.status === 'live' ? '🔴 JETZT LIVE' : '⏰ GLEICH LIVE'}
                </span>
                <strong>{m.title}</strong>
                <span className="dmaxAlertBanner__time">
                  {m.startLocal}–{m.endLocal} Uhr · Treffer: {m.keyword}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* EPG Now / Next */}
        {epgLoading && !epg ? (
          <div className="epgLoading">⏳ Lade aktuelles DMAX-Programm (Europe/Madrid)…</div>
        ) : epg && epg.ok ? (
          <div className="epgSection">
            <div className="epgNowNextGrid">
              <div className={`epgCard epgCard--now ${epg.current?.matchedAlert ? 'epgCard--matched' : ''}`}>
                <div className="epgCard__labelRow">
                  <span className="liveBadge">● JETZT LIVE</span>
                  {epg.current && (
                    <span className="epgCard__time">
                      {epg.current.startLocal}–{epg.current.endLocal} Uhr ({epg.current.durationMin} Min.)
                    </span>
                  )}
                </div>
                {epg.current ? (
                  <>
                    <h2 className="epgCard__title">{epg.current.title}</h2>
                    {epg.current.matchedAlert && (
                      <span className="epgMatchBadge">🔔 Alert-Treffer: {epg.current.matchedAlert}</span>
                    )}
                    {epg.current.description && (
                      <p className="epgCard__desc">{epg.current.description}</p>
                    )}
                  </>
                ) : (
                  <p className="epgCard__desc">Keine laufende Sendung im EPG gemeldet.</p>
                )}
              </div>

              <div className={`epgCard ${epg.next?.matchedAlert ? 'epgCard--matched' : ''}`}>
                <div className="epgCard__labelRow">
                  <span className="epgNextBadge">DANACH</span>
                  {epg.next && (
                    <span className="epgCard__time">
                      {epg.next.startLocal}–{epg.next.endLocal} Uhr ({epg.next.durationMin} Min.)
                    </span>
                  )}
                </div>
                {epg.next ? (
                  <>
                    <h2 className="epgCard__title">{epg.next.title}</h2>
                    {epg.next.matchedAlert && (
                      <span className="epgMatchBadge">🔔 Alert-Treffer: {epg.next.matchedAlert}</span>
                    )}
                    {epg.next.description && (
                      <p className="epgCard__desc">{epg.next.description}</p>
                    )}
                  </>
                ) : (
                  <p className="epgCard__desc">Keine nächste Sendung verfügbar.</p>
                )}
              </div>
            </div>

            {upcomingToShow.length > 0 && (
              <div className="epgUpcoming">
                <div className="epgUpcoming__header">
                  <span>
                    Nächste Sendungen (Europe/Madrid)
                    {matchedUpcomingCount > 0 ? ` · 🔔 ${matchedUpcomingCount} Treffer` : ''}
                  </span>
                  {(epg.upcoming?.length ?? 0) > 8 && (
                    <button
                      type="button"
                      className="epgToggleBtn"
                      onClick={() => setShowAllUpcoming((v) => !v)}
                    >
                      {showAllUpcoming
                        ? 'Weniger anzeigen'
                        : `Alle ${epg.upcoming.length} Sendungen anzeigen`}
                    </button>
                  )}
                </div>
                <div className="epgUpcoming__list">
                  {upcomingToShow.map((ev) => (
                    <div
                      key={ev.id}
                      className={`epgUpcoming__row ${ev.matchedAlert ? 'epgUpcoming__row--matched' : ''}`}
                    >
                      <span className="epgUpcoming__time">{ev.startDateLocal}</span>
                      <span className="epgUpcoming__title">{ev.title}</span>
                      {ev.matchedAlert && (
                        <span className="epgMatchPill">🔔 {ev.matchedAlert}</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="epgFallback">
            <span>⚠️ DMAX-EPG momentan nicht erreichbar.</span>
            <a
              href={epg?.fallbackUrl || 'https://dmax.marca.com/programacion'}
              target="_blank"
              rel="noopener noreferrer"
              className="liveSecondaryBtn"
            >
              Programm direkt bei DMAX öffnen ↗
            </a>
          </div>
        )}
      </section>

      {/* 2. Programm-Benachrichtigungen (Alerts) */}
      <section className="alertsPanel" aria-label="Programm-Benachrichtigungen">
        <div className="alertsPanel__header">
          <div>
            <h2 className="sectionHeading">
              🔔 Programm-Benachrichtigungen{' '}
              <span className="sectionCount">
                ({activeAlertsCount} von {alerts.length} aktiv)
              </span>
            </h2>
            <p className="sectionSub">
              Schalte einzelne Sendungen an/aus, nimm sie komplett raus oder füge neue Reihen hinzu.
              Aktive Benachrichtigungen werden zusätzlich automatisch im Hintergrund für Chat-Hinweise geprüft.
            </p>
          </div>

          <div className="alertsPanel__headerBtns">
            <button
              type="button"
              className={`notifyToggleBtn ${browserNotify ? 'notifyToggleBtn--active' : ''}`}
              onClick={handleToggleBrowserNotify}
              disabled={notifyPermission === 'unsupported'}
              title="Browser-Benachrichtigung bei Live-Start oder 15 Min. vorher"
            >
              {browserNotify ? '✅ Browser-Hinweise aktiv' : '🔔 Browser-Hinweise aktivieren'}
            </button>
            <button
              type="button"
              className="liveSecondaryBtn"
              onClick={handleResetDefaultAlerts}
              disabled={alertBusy}
              title="Standard-Reihen für DMAX Fuerzas de Seguridad wiederherstellen"
            >
              ↺ Standard
            </button>
          </div>
        </div>

        {alertStatusMsg && <div className="alertsStatusMsg">{alertStatusMsg}</div>}

        {alertsLoading ? (
          <div className="epgLoading">⏳ Lade Benachrichtigungen…</div>
        ) : alerts.length === 0 ? (
          <div className="alertsEmpty">
            Keine Sendungen in der Benachrichtigungsliste. Füge unten eine Sendung hinzu oder stelle die Standard-Reihen wieder her.
          </div>
        ) : (
          <div className="alertsList">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                className={`alertRow ${alert.enabled ? 'alertRow--on' : 'alertRow--off'}`}
              >
                <button
                  type="button"
                  className={`alertSwitch ${alert.enabled ? 'alertSwitch--on' : ''}`}
                  role="switch"
                  aria-checked={alert.enabled}
                  onClick={() => handleToggleAlert(alert)}
                  title={alert.enabled ? 'Benachrichtigung pausieren' : 'Benachrichtigung aktivieren'}
                >
                  <span className="alertSwitch__knob" />
                </button>

                <div className="alertRow__info">
                  <span className="alertRow__keyword">{alert.keyword}</span>
                  <span className="alertRow__channel">{alert.channel}</span>
                </div>

                <button
                  type="button"
                  className="alertRemoveBtn"
                  onClick={() => handleRemoveAlert(alert)}
                  aria-label={`${alert.keyword} aus Benachrichtigungen rausnehmen`}
                >
                  ✕ Rausnehmen
                </button>
              </div>
            ))}
          </div>
        )}

        <form className="alertAddForm" onSubmit={handleAddAlert}>
          <input
            type="text"
            className="alertAddForm__input"
            value={newKeyword}
            onChange={(e) => setNewKeyword(e.target.value)}
            placeholder="Neue Sendung hinzufügen (z. B. Guardia Civil, Alerta 091…)"
            maxLength={80}
            aria-label="Sendungsname für Benachrichtigung"
          />
          <select
            className="alertAddForm__select"
            value={newChannel}
            onChange={(e) => setNewChannel(e.target.value as AlertChannel)}
            aria-label="Sender auswählen"
          >
            <option value="DMAX España">DMAX España</option>
            <option value="Alle Sender">Alle Sender</option>
          </select>
          <button
            type="submit"
            className="primaryCta"
            disabled={alertBusy || !newKeyword.trim()}
          >
            + Sendung hinzufügen
          </button>
        </form>
      </section>

      {/* 3. Offizielle DMAX Fuerzas de Seguridad YouTube-Folgen */}
      <section className="dmaxYtSection" aria-label="Offizielle DMAX Fuerzas de Seguridad Folgen">
        <div className="sectionHeaderRow">
          <div>
            <h2 className="sectionHeading">🚓 Offizielle DMAX „Fuerzas de Seguridad“-Folgen</h2>
            <p className="sectionSub">
              Geprüfte offizielle DMAX-YouTube-Folgen (091, Control de Carreteras, Seprona &amp; Grenzschutz) – direkt hier abspielbar.
            </p>
          </div>
        </div>

        <div ref={ytPlayerRef} />
        {activeEpisode && (
          <div className="dmaxYtPlayerCard">
            <div className="dmaxYtPlayerCard__bar">
              <div>
                <span className="epgMatchBadge">{activeEpisode.series}</span>{' '}
                <strong>{activeEpisode.title}</strong>
              </div>
              <button
                type="button"
                className="liveCloseBtn"
                onClick={() => setActiveEpisode(null)}
              >
                ✕ Schließen
              </button>
            </div>
            <div className="dmaxYtPlayerCard__frameWrap">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${activeEpisode.youtubeId}?autoplay=1&rel=0`}
                title={activeEpisode.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="dmaxYtPlayerCard__iframe"
              />
            </div>
          </div>
        )}

        <div className="dmaxYtGrid">
          {DMAX_YOUTUBE_EPISODES.map((ep) => {
            const isPlaying = activeEpisode?.id === ep.id;
            return (
              <button
                key={ep.id}
                type="button"
                className={`dmaxYtCard ${isPlaying ? 'dmaxYtCard--active' : ''}`}
                onClick={() => handleSelectEpisode(ep)}
              >
                <div className="dmaxYtCard__thumbWrap">
                  <img
                    src={`https://i.ytimg.com/vi/${ep.youtubeId}/hqdefault.jpg`}
                    alt={ep.title}
                    className="dmaxYtCard__thumb"
                    loading="lazy"
                  />
                  <span className="dmaxYtCard__play">{isPlaying ? '▶ Läuft' : '▶ Abspielen'}</span>
                  <span className="dmaxYtCard__lang">{ep.language}</span>
                </div>
                <div className="dmaxYtCard__body">
                  <span className="dmaxYtCard__series">{ep.series}</span>
                  <h3 className="dmaxYtCard__title">{ep.title}</h3>
                  <p className="dmaxYtCard__note">{ep.note}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Freie Live-TV-Sender (ES + DE + Eigene M3U) */}
      <section className="channelsSection" aria-label="Freie Live-TV-Sender">
        <div ref={playerTopRef} />
        {activeChannel && (
          <HlsPlayer channel={activeChannel} onClose={() => setActiveChannel(null)} />
        )}

        <div className="sectionHeaderRow">
          <div>
            <h2 className="sectionHeading">📺 Freie Live-TV-Sender (Spanien &amp; Deutschland)</h2>
            <p className="sectionSub">
              Offizielle Free-to-Air-Streams (TDTChannels &amp; Free-TV/IPTV) direkt per HLS im Browser.
            </p>
          </div>
          <div className="liveHeaderActions">
            {onStartZapping && (
              <button
                type="button"
                className="primaryCta"
                onClick={() => onStartZapping('live-tv')}
              >
                ⚡ Sendersuchlauf starten
              </button>
            )}
            <button
              type="button"
              className="zapScanBtn"
              onClick={handleRunChannelScan}
              disabled={scanBusy}
            >
              {scanBusy ? '⏳ Suchlauf läuft…' : '🔍 Sender prüfen'}
            </button>
            <button
              type="button"
              className={`liveSecondaryBtn ${m3uOpen ? 'liveSecondaryBtn--active' : ''}`}
              onClick={() => setM3uOpen((v) => !v)}
            >
              📁 Eigene M3U {customChannels.length > 0 ? `(${customChannels.length})` : 'importieren'}
            </button>
          </div>
        </div>

        {(scanBusy || scanResult) && (
          <div className="liveScanBanner" role="status">
            {scanBusy ? (
              <span>⏳ Sendersuchlauf läuft – prüfe freie ES/DE-Streams auf Erreichbarkeit…</span>
            ) : scanResult ? (
              <span>
                ✅ Sendersuchlauf: <strong>{scanResult.reachableCount} von {scanResult.scanned}</strong> geprüften Sendern direkt erreichbar
                {scanResult.counts ? ` (🇪🇸 ${scanResult.counts.ES} · 🇩🇪 ${scanResult.counts.DE})` : ''}
                {onStartZapping && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      className="zapResetLink"
                      onClick={() => onStartZapping('live-tv')}
                    >
                      Jetzt im Zapping durchschalten →
                    </button>
                  </>
                )}
              </span>
            ) : null}
          </div>
        )}

        {/* 5. Collapsible Custom M3U Import Panel */}
        {m3uOpen && (
          <div className="m3uPanel">
            <div className="m3uPanel__head">
              <div>
                <h3 className="m3uPanel__title">📁 Eigene M3U / M3U8-Playlist importieren</h3>
                <p className="m3uPanel__sub">
                  Wird nur lokal in deinem Browser gespeichert (localStorage). Du kannst eine Playlist-URL laden, #EXTM3U-Text einfügen oder eine .m3u-Datei wählen.
                </p>
              </div>
              {customChannels.length > 0 && (
                <button
                  type="button"
                  className="alertRemoveBtn"
                  onClick={handleClearCustomM3u}
                >
                  🗑 Liste leeren ({customChannels.length})
                </button>
              )}
            </div>

            {m3uFeedback && (
              <div className={`m3uFeedback m3uFeedback--${m3uFeedback.type}`}>
                {m3uFeedback.text}
              </div>
            )}

            <form className="m3uUrlForm" onSubmit={handleImportM3uUrl}>
              <input
                type="url"
                className="alertAddForm__input"
                value={m3uUrl}
                onChange={(e) => setM3uUrl(e.target.value)}
                placeholder="https://…/playlist.m3u8"
                aria-label="M3U Playlist URL"
              />
              <button
                type="submit"
                className="primaryCta"
                disabled={m3uBusy || !m3uUrl.trim()}
              >
                {m3uBusy ? '⏳ Lädt…' : 'URL laden'}
              </button>
            </form>

            <div className="m3uRawRow">
              <textarea
                className="m3uTextarea"
                rows={3}
                value={m3uRaw}
                onChange={(e) => setM3uRaw(e.target.value)}
                placeholder={'#EXTM3U\n#EXTINF:-1,Mein Sender\nhttps://beispiel.de/live/stream.m3u8'}
                aria-label="Roher M3U Text"
              />
              <div className="m3uRawActions">
                <button
                  type="button"
                  className="liveSecondaryBtn"
                  onClick={handleImportM3uText}
                  disabled={!m3uRaw.trim()}
                >
                  Text importieren
                </button>
                <label className="liveSecondaryBtn m3uFileLabel">
                  📄 .m3u-Datei wählen
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".m3u,.m3u8,text/plain"
                    onChange={handleM3uFileChange}
                    className="srOnlyInput"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        <div className="channelControls">
          <div className="filterPills" role="group" aria-label="Länderfilter">
            {(
              [
                { id: 'ALL', label: `Alle (${counts.ALL})` },
                { id: 'ES', label: `🇪🇸 Spanien (${counts.ES})` },
                { id: 'DE', label: `🇩🇪 Deutschland (${counts.DE})` },
                { id: 'CUSTOM', label: `📁 Eigene M3U (${counts.CUSTOM})` },
              ] as { id: CountryFilter; label: string }[]
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                className={`filterPill ${countryFilter === chip.id ? 'filterPill--active' : ''}`}
                onClick={() => setCountryFilter(chip.id)}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="channelSearchBox">
            <input
              type="search"
              className="channelSearchBox__input"
              value={channelSearch}
              onChange={(e) => setChannelSearch(e.target.value)}
              placeholder="Sender suchen (z. B. La 1, 24h, ARD, ZDF, arte…)"
              aria-label="Live-TV-Sender suchen"
            />
          </div>
        </div>

        {channelsLoading ? (
          <div className="epgLoading">⏳ Lade spanische &amp; deutsche Free-TV-Sender…</div>
        ) : channelsError && filteredChannels.length === 0 ? (
          <div className="epgFallback">⚠️ {channelsError}</div>
        ) : filteredChannels.length === 0 ? (
          <div className="alertsEmpty">
            {countryFilter === 'CUSTOM'
              ? 'Noch keine eigenen M3U-Sender importiert. Klicke oben auf „📁 Eigene M3U importieren“.'
              : 'Keine Sender für diese Suche gefunden.'}
          </div>
        ) : (
          <div className="channelGrid">
            {filteredChannels.map((ch) => {
              const isSelected = activeChannel?.id === ch.id;
              const flag = ch.country === 'ES' ? '🇪🇸' : ch.country === 'DE' ? '🇩🇪' : '📁';
              return (
                <button
                  key={ch.id}
                  type="button"
                  className={`channelCard ${isSelected ? 'channelCard--active' : ''}`}
                  onClick={() => handleSelectChannel(ch)}
                >
                  <div className="channelCard__logoWrap">
                    {ch.logo ? (
                      <img
                        src={ch.logo}
                        alt=""
                        className="channelCard__logo"
                        loading="lazy"
                      />
                    ) : (
                      <span className="channelCard__logoFallback">{flag}</span>
                    )}
                  </div>
                  <div className="channelCard__meta">
                    <span className="channelCard__name">{ch.name}</span>
                    <span className="channelCard__cat">
                      {flag} {ch.category}
                    </span>
                  </div>
                  <span className="channelCard__play">{isSelected ? '●' : '▶'}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
