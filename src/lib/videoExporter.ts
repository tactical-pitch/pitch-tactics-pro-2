import {
  evaluatePlayAtTime,
  FORMATION_LABELS,
  getTotalPlayDuration,
  ZONE_LABELS,
} from '../shared/plays';
import type { TacticalPlay } from '../shared/types';
import { renderRugbyPitchFrame } from './pitchRenderer';

function pickSupportedVideoMimeType(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' };
  }
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1.42001f', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', ext: 'webm' };
}

function createSafeRecorder(stream: MediaStream, mimeType: string): MediaRecorder {
  if (mimeType) {
    try {
      return new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_500_000 });
    } catch {
      try {
        return new MediaRecorder(stream, { mimeType });
      } catch {
        // Fall through to browser default encoder
      }
    }
  }
  return new MediaRecorder(stream);
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'tactical-play'
  );
}

export interface ExportVideoOptions {
  play: TacticalPlay;
  highlightPlayerId?: string | null;
  speed?: number; // 0.5..1.5
  onProgress?: (pct: number, stepLabel: string) => void;
  signal?: AbortSignal;
}

export interface ExportVideoResult {
  filename: string;
  mimeType: string;
  blob: Blob;
  format: 'mp4' | 'webm';
}

export async function exportPlayToVideo(opts: ExportVideoOptions): Promise<ExportVideoResult> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('Video export is not supported in this browser.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize video canvas.');
  }

  const captureStream = (
    canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }
  ).captureStream;
  if (typeof captureStream !== 'function') {
    throw new Error('Your browser does not support capturing video from the tactical board.');
  }

  const { mimeType, ext } = pickSupportedVideoMimeType();
  const stream = captureStream.call(canvas, 30);
  const recorder = createSafeRecorder(stream, mimeType);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      const finalType = mimeType || recorder.mimeType || 'video/webm';
      resolve(new Blob(chunks, { type: finalType }));
    };
    recorder.onerror = () => {
      reject(new Error('Video recording failed.'));
    };
  });

  const speed = opts.speed && opts.speed > 0 ? opts.speed : 1;
  const totalPlaySec = getTotalPlayDuration(opts.play.steps);
  const introHoldSec = 0.7;
  const outroHoldSec = 0.9;
  const renderDurationSec = introHoldSec + totalPlaySec / speed + outroHoldSec;

  const title = `${opts.play.name}  ·  ${FORMATION_LABELS[opts.play.anchorConfig.formation]} · ${ZONE_LABELS[opts.play.anchorConfig.zone]}`;

  recorder.start(100);

  const startMs = performance.now();

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
      stream.getTracks().forEach((t) => t.stop());
      reject(new DOMException('Video export cancelled', 'AbortError'));
    };

    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    const tick = () => {
      if (opts.signal?.aborted) return;
      const elapsedSec = (performance.now() - startMs) / 1000;
      const playTime = Math.max(0, Math.min(totalPlaySec, (elapsedSec - introHoldSec) * speed));
      const frame = evaluatePlayAtTime(opts.play.steps, playTime);

      const subtitle =
        elapsedSec < introHoldSec
          ? `Ready · ${opts.play.steps[0]?.label || opts.play.name}`
          : elapsedSec > introHoldSec + totalPlaySec / speed
            ? `Complete · ${opts.play.steps[opts.play.steps.length - 1]?.label || opts.play.name}`
            : `Step ${frame.stepIndex + 1} / ${opts.play.steps.length} · ${frame.label || opts.play.name}`;

      renderRugbyPitchFrame(ctx, {
        width: 1280,
        height: 720,
        topOffsetPx: 54,
        bottomOffsetPx: 48,
        players: frame.players,
        ball: frame.ball,
        drawings: frame.drawings,
        highlightPlayerId: opts.highlightPlayerId,
        bannerTitle: title,
        bannerSubtitle: subtitle,
      });

      const pct = Math.min(100, Math.round((elapsedSec / renderDurationSec) * 100));
      opts.onProgress?.(pct, subtitle);

      if (elapsedSec >= renderDurationSec) {
        if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
        try {
          recorder.stop();
        } catch {
          // Ignore
        }
        stream.getTracks().forEach((t) => t.stop());
        resolve();
        return;
      }

      window.setTimeout(tick, 33);
    };

    tick();
  });

  const blob = await stopPromise;
  const resolvedExt: 'mp4' | 'webm' = blob.type.includes('mp4') ? 'mp4' : ext;
  const filename = `${slugify(opts.play.name)}.${resolvedExt}`;

  // Trigger download (keep object URL alive for 60s so slower Android/Huawei download managers finish cleanly)
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);

  return { filename, mimeType: blob.type, blob, format: resolvedExt };
}
