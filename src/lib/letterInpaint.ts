/** v29: Entfernt nur die Buchstaben von "go to mycamtv.com" samt Kontur.
 * Die Form ist bei allen mycamtv-Sendern gleich; alle uebrigen Pixel bleiben transparent. */
const W = 600;
const H = 75;
const CORE_RLE = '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';

interface Plan {
  core: Uint8Array;
  targets: Int32Array;
  sources: Int32Array;
  weights: Float32Array;
  pinkSamples: Int32Array;
}

let plan: Plan | null = null;

function getPlan(): Plan {
  if (plan) return plan;
  const core = new Uint8Array(W * H);
  const raw = atob(CORE_RLE);
  let pos = 0;
  let value = 0;
  let run = 0;
  let shift = 0;
  for (let i = 0; i < raw.length; i++) {
    const b = raw.charCodeAt(i);
    run |= (b & 127) << shift;
    if (b & 128) {
      shift += 7;
    } else {
      if (value) core.fill(1, pos, pos + run);
      pos += run;
      value ^= 1;
      run = 0;
      shift = 0;
    }
  }

  // Kontur und Kantenglaettung mit einbeziehen, nur entlang der Buchstabenform
  const mask = new Uint8Array(W * H);
  const offsets: number[] = [];
  for (let y = -5; y <= 5; y++) {
    for (let x = -5; x <= 5; x++) {
      if (x * x + y * y <= 27) offsets.push(y * W + x);
    }
  }
  for (let y = 5; y < H - 5; y++) {
    for (let x = 5; x < W - 5; x++) {
      const i = y * W + x;
      if (!core[i]) continue;
      // Schrift liegt mit Abstand innerhalb des Ausschnitts
      for (const o of offsets) mask[i + o] = 1;
    }
  }

  const targets: number[] = [];
  const sources: number[] = [];
  const weights: number[] = [];
  const dirs = [[0,-1],[0,1],[-1,0],[1,0],[-1,-1],[1,-1],[-1,1],[1,1]];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      targets.push(i * 4);
      let sum = 0;
      const local: number[] = [];
      for (const [ddx, ddy] of dirs) {
        let found = -1;
        let weight = 0;
        for (let d = 1; d < 100; d++) {
          const xx = x + ddx * d;
          const yy = y + ddy * d;
          if (xx < 0 || xx >= W || yy < 0 || yy >= H) break;
          const j = yy * W + xx;
          if (!mask[j]) {
            found = j * 4;
            const dist = d * (ddx && ddy ? 1.414 : 1);
            weight = 1 / (dist * dist + 2);
            break;
          }
        }
        if (found >= 0) {
          local.push(found, weight);
          sum += weight;
        }
      }
      for (let k = 0; k < 8; k++) {
        if (k * 2 < local.length) {
          sources.push(local[k * 2]);
          weights.push(local[k * 2 + 1] / sum);
        } else {
          sources.push(0);
          weights.push(0);
        }
      }
    }
  }
  const samples: number[] = [];
  for (let i = 0; i < W * H; i += 3) {
    // rechter Teil: rosa "mycamtv.com"
    if (i % W > W * 0.31 && core[i]) samples.push(i * 4);
  }
  plan = {
    core,
    targets: Int32Array.from(targets),
    sources: Int32Array.from(sources),
    weights: Float32Array.from(weights),
    pinkSamples: Int32Array.from(samples),
  };
  return plan;
}

export class LetterInpainter {
  private input = document.createElement('canvas');
  private output = document.createElement('canvas');
  private ictx: CanvasRenderingContext2D | null;
  private octx: CanvasRenderingContext2D | null;
  private out: ImageData;
  private last = -Infinity;
  private visible = false;

  constructor() {
    this.input.width = this.output.width = W;
    this.input.height = this.output.height = H;
    this.ictx = this.input.getContext('2d', { willReadFrequently: true });
    this.octx = this.output.getContext('2d');
    if (!this.ictx || !this.octx) throw new Error('Canvas nicht verfuegbar');
    this.out = this.octx.createImageData(W, H);
  }

  draw(
    ctx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    r: { x: number; y: number; w: number; h: number },
    dx: number, dy: number, dw: number, dh: number,
    now: number,
    tile: boolean
  ) {
    const ictx = this.ictx!;
    const octx = this.octx!;
    if (now - this.last >= (tile ? 200 : 80)) {
      this.last = now;
      const p = getPlan();
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      ictx.drawImage(video, (r.x / 100) * vw, (r.y / 100) * vh, (r.w / 100) * vw, (r.h / 100) * vh, 0, 0, W, H);
      // Wirft bei fremdem, nicht lesbarem Stream; dann zeichnet Kombi hier nichts.
      const src = ictx.getImageData(0, 0, W, H).data;
      let pink = 0;
      for (let k = 0; k < p.pinkSamples.length; k++) {
        const i = p.pinkSamples[k];
        const R = src[i], G = src[i + 1], B = src[i + 2];
        if (R > 100 && R - G > 55 && B - G > 10 && R > B + 30) pink++;
      }
      this.visible = pink > p.pinkSamples.length * 0.18;
      if (this.visible) {
        const dst = this.out.data;
        const { targets, sources, weights } = p;
        for (let k = 0; k < targets.length; k++) {
          let R = 0, G = 0, B = 0;
          const base = k * 8;
          for (let j = 0; j < 8; j++) {
            const wt = weights[base + j];
            if (!wt) continue;
            const s = sources[base + j];
            R += src[s] * wt;
            G += src[s + 1] * wt;
            B += src[s + 2] * wt;
          }
          const i = targets[k];
          dst[i] = R;
          dst[i + 1] = G;
          dst[i + 2] = B;
          dst[i + 3] = 255;
        }
        octx.putImageData(this.out, 0, 0);
      }
    }
    if (this.visible) ctx.drawImage(this.output, dx, dy, dw, dh);
  }
}
