import { useState, type CSSProperties } from 'react';
import type { LiveChannel } from '../model/liveTv';
import { isAdultChannelLike } from '../lib/adultMix';

const PALETTES: [string, string, string][] = [
  ['#1d4ed8', '#312e81', '#111827'],
  ['#0f766e', '#164e63', '#0f172a'],
  ['#7c3aed', '#4338ca', '#1e1b4b'],
  ['#c2410c', '#9f1239', '#292524'],
  ['#0369a1', '#1e40af', '#172554'],
  ['#a21caf', '#6d28d9', '#2e1065'],
  ['#047857', '#115e59', '#132a2b'],
  ['#b45309', '#92400e', '#3f1d2e'],
];
const ADULT_PALETTES: [string, string, string][] = [
  ['#be185d', '#701a75', '#3b0764'],
  ['#9f1239', '#831843', '#4c0519'],
  ['#a21caf', '#7e22ce', '#3b0764'],
  ['#c2415c', '#9d174d', '#581c87'],
  ['#db2777', '#9f1239', '#4c1d95'],
];

function hashOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

export function backdropStyle(key: string, adult = false): CSSProperties {
  const p = adult ? ADULT_PALETTES : PALETTES;
  const [a, b, c] = p[hashOf(key) % p.length];
  return {
    background: `radial-gradient(circle at 85% 15%, rgba(255,255,255,0.24), transparent 42%), radial-gradient(circle at 8% 95%, rgba(255,255,255,0.12), transparent 40%), linear-gradient(135deg, ${a} 0%, ${b} 55%, ${c} 100%)`,
  };
}

const frames = new Map<string, string>();
const lastCapture = new WeakMap<HTMLVideoElement, number>();

/** Keep a small last-frame image in memory when the stream allows canvas access. */
export function rememberFrame(id: string, video: HTMLVideoElement, force = false): void {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  const now = Date.now();
  if (!force && now - (lastCapture.get(video) || 0) < 4000) return;
  lastCapture.set(video, now);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, 32, 18);
    let bright = false;
    for (let i = 0; i < pixels.data.length; i += 4) {
      if (pixels.data[i] + pixels.data[i + 1] + pixels.data[i + 2] > 45) {
        bright = true;
        break;
      }
    }
    if (!bright) return;
    const url = canvas.toDataURL('image/jpeg', 0.72);
    frames.delete(id);
    frames.set(id, url);
    if (frames.size > 60) {
      const first = frames.keys().next().value;
      if (first !== undefined) frames.delete(first);
    }
  } catch {
    // Cross-origin streams cannot always be captured; keep the gradient card.
  }
}

export default function ChannelBackdrop({ channel }: { channel: LiveChannel }) {
  const [failed, setFailed] = useState('');
  const adult = isAdultChannelLike(channel);
  const frame = frames.get(channel.id);
  const hasLogo = Boolean(channel.logo && failed !== channel.logo);
  return (
    <div
      className={'kfWallTile__placeholder kfChannelBackdrop' + (adult ? ' kfChannelBackdrop--adult' : '')}
      style={backdropStyle(channel.id || channel.name, adult)}
      aria-hidden="true"
    >
      {frame && <img className="kfChannelBackdrop__frame" src={frame} alt="" />}
      {!frame && (
        <div className="kfChannelBackdrop__content">
          {adult ? (
            <>
              <span className="kfChannelBackdrop__adultIcon">18+</span>
              <span className="kfChannelBackdrop__title">{channel.name}</span>
            </>
          ) : hasLogo ? (
            <img
              className="kfChannelBackdrop__logo"
              src={channel.logo}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setFailed(channel.logo)}
            />
          ) : (
            <>
              <span className="kfChannelBackdrop__category">{channel.category || 'Live-TV'}</span>
              <span className="kfChannelBackdrop__title">{channel.name}</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
