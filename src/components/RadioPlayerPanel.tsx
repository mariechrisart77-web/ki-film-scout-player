import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import type { RadioStation } from '../model/liveTv';

interface RadioPlayerPanelProps {
  stations: RadioStation[];
  loading: boolean;
  onStopTvForRadio?: () => void;
}

const RADIO_SPEEDS = [0.75, 0.85, 1, 1.25];

export default function RadioPlayerPanel({
  stations,
  loading,
  onStopTvForRadio,
}: RadioPlayerPanelProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [activeStation, setActiveStation] = useState<RadioStation | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>('idle');
  const [rate, setRate] = useState<number>(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !activeStation) return;

    let cancelled = false;
    setErrorMsg(null);
    setStatus('loading');

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const onPlay = () => {
      if (cancelled) return;
      setIsPlaying(true);
      setStatus('playing');
      audio.playbackRate = rate;
    };
    const onPause = () => {
      if (cancelled) return;
      setIsPlaying(false);
      setStatus((prev) => (prev === 'error' ? 'error' : 'paused'));
    };
    const onWaiting = () => {
      if (!cancelled) setStatus('loading');
    };
    const onErr = () => {
      if (cancelled) return;
      setIsPlaying(false);
      setStatus('error');
      setErrorMsg('Stream konnte gerade nicht gestartet werden. Tippe erneut oder wähle einen anderen Sender.');
    };

    audio.addEventListener('playing', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('error', onErr);

    const isHls =
      activeStation.format === 'm3u8' || activeStation.streamUrl.toLowerCase().includes('.m3u8');
    const supportsNativeHls = Boolean(
      audio.canPlayType('application/vnd.apple.mpegurl') ||
        audio.canPlayType('application/x-mpegURL')
    );

    if (isHls && !supportsNativeHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
        backBufferLength: 60,
      });
      hlsRef.current = hls;
      hls.loadSource(activeStation.streamUrl);
      hls.attachMedia(audio);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        audio.playbackRate = rate;
        audio.play().catch(() => {
          if (!cancelled) setStatus('paused');
        });
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal && !cancelled) {
          hls.destroy();
          if (hlsRef.current === hls) hlsRef.current = null;
          onErr();
        }
      });
    } else {
      audio.src = activeStation.streamUrl;
      audio.playbackRate = rate;
      audio.play().catch(() => {
        if (!cancelled) setStatus('paused');
      });
    }

    return () => {
      cancelled = true;
      audio.removeEventListener('playing', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('error', onErr);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStation]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.playbackRate = rate;
    }
  }, [rate]);

  const handleTogglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !activeStation) return;
    if (audio.paused) {
      audio.playbackRate = rate;
      audio.play().catch(() => {
        setErrorMsg('Tippe nochmal auf Play, um Audio im Browser zu starten.');
      });
    } else {
      audio.pause();
    }
  };

  const handleSelectStation = (station: RadioStation) => {
    onStopTvForRadio?.();
    if (activeStation?.id === station.id) {
      handleTogglePlay();
      return;
    }
    setActiveStation(station);
  };

  const handleRewind5 = () => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      audio.currentTime = Math.max(0, audio.currentTime - 5);
    } catch {
      // ignore if stream has no seekable buffer yet
    }
  };

  return (
    <section className="remotePanel" aria-label="Spanisches Radio zum Lernen">
      <div className="radioPlayerCard">
        <audio ref={audioRef} playsInline preload="none" />

        <div className="radioPlayerCard__head">
          <div className="radioPlayerCard__icon" aria-hidden="true">
            {isPlaying ? '🎙️' : '📻'}
          </div>
          <div className="radioPlayerCard__meta">
            <span className="radioPlayerCard__eyebrow">
              🇪🇸 Spanisches Lern-Radio
              {status === 'playing' && <span className="radioLiveDot">● Live</span>}
              {status === 'loading' && <span className="radioLoadingBadge">⏳ Lädt…</span>}
            </span>
            <h2 className="radioPlayerCard__title">
              {activeStation ? activeStation.name : 'Wähle unten einen Radiosender'}
            </h2>
            <p className="radioPlayerCard__sub">
              {activeStation
                ? activeStation.learningTip
                : 'Echte spanische Nachrichten- & Talk-Sender mit Tempo-Bremse (0.75× / 0.85×) und ↺ -5s.'}
            </p>
          </div>
        </div>

        {errorMsg && <div className="radioPlayerCard__error">⚠️ {errorMsg}</div>}

        <div className="radioPlayerCard__controls">
          <button
            type="button"
            className={`radioCtrlBtn radioCtrlBtn--play ${isPlaying ? 'radioCtrlBtn--active' : ''}`}
            onClick={handleTogglePlay}
            disabled={!activeStation}
          >
            {isPlaying ? '⏸ Pause' : '▶ Play'}
          </button>

          <button
            type="button"
            className="radioCtrlBtn"
            onClick={handleRewind5}
            disabled={!activeStation}
            title="5 Sekunden zurückspulen"
          >
            ↺ -5s
          </button>

          <div className="radioSpeedPills" role="group" aria-label="Hörtempo">
            {RADIO_SPEEDS.map((r) => (
              <button
                key={r}
                type="button"
                className={`radioSpeedPill ${rate === r ? 'radioSpeedPill--active' : ''}`}
                onClick={() => setRate(r)}
                aria-pressed={rate === r}
              >
                {r}×
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="radioListHead">
        <h3 className="radioListHead__title">🎧 Geprüfte spanische Sender ({stations.length})</h3>
        <span className="radioListHead__sub">HTTPS · Direkt im Player</span>
      </div>

      {loading && stations.length === 0 ? (
        <div className="remoteEmpty">⏳ Lade spanische Radiosender…</div>
      ) : (
        <div className="tvGuideList">
          {stations.map((st) => {
            const isActive = activeStation?.id === st.id;
            return (
              <div
                key={st.id}
                className={`tvGuideRow radioRow ${isActive ? 'tvGuideRow--active' : ''}`}
              >
                <button
                  type="button"
                  className="tvGuideRow__main"
                  onClick={() => handleSelectStation(st)}
                >
                  <span className="tvGuideRow__logoWrap">
                    {st.logo ? (
                      <img src={st.logo} alt="" className="tvGuideRow__logo" loading="lazy" />
                    ) : (
                      <span className="tvGuideRow__flag">📻</span>
                    )}
                  </span>
                  <span className="tvGuideRow__body">
                    <span className="tvGuideRow__head">
                      <span className="tvGuideRow__name">{st.name}</span>
                      <span className="tvGuideRow__cat">🇪🇸 {st.category}</span>
                      {isActive && isPlaying && (
                        <span className="tvGuideRow__liveBadge">● Läuft</span>
                      )}
                    </span>
                    <span className="tvGuideRow__desc">{st.description}</span>
                    <span className="radioRow__tip">💡 {st.learningTip}</span>
                  </span>
                </button>
                <div className="tvGuideRow__actions">
                  <button
                    type="button"
                    className={`radioRow__playBtn ${isActive && isPlaying ? 'radioRow__playBtn--active' : ''}`}
                    onClick={() => handleSelectStation(st)}
                    aria-label={`${st.name} abspielen`}
                  >
                    {isActive && isPlaying ? '⏸' : '▶'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
