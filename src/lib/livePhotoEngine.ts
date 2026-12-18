import { clamp } from './autoIntelligence';

/**
 * Lightweight zero-lag Live Photo ring buffer.
 * Stores small pre-allocated canvas frames in RAM instead of calling synchronous
 * JPEG `toDataURL()` on the main thread every frame (which kills mobile camera FPS).
 */
export class LivePhotoRingBuffer {
  private frames: HTMLCanvasElement[] = [];
  private maxFrames: number;
  private writeIdx = 0;

  constructor(maxFrames = 8) {
    this.maxFrames = maxFrames;
  }

  public pushFrame(
    video: HTMLVideoElement,
    digitalZoom: number,
    mirrorX = false
  ): void {
    if (video.readyState < 2 || video.videoWidth === 0) return;

    const vW = video.videoWidth;
    const vH = video.videoHeight;
    const aspect = vW / vH;
    const targetLong = 480;
    const outW = vW >= vH ? targetLong : Math.round(targetLong * aspect);
    const outH = vW >= vH ? Math.round(targetLong / aspect) : targetLong;

    // Reuse pooled canvas object to avoid GC pauses
    let slot = this.frames[this.writeIdx];
    if (!slot) {
      slot = document.createElement('canvas');
      this.frames[this.writeIdx] = slot;
    }
    if (slot.width !== outW || slot.height !== outH) {
      slot.width = outW;
      slot.height = outH;
    }

    const ctx = slot.getContext('2d');
    if (!ctx) return;

    const z = Math.max(1, digitalZoom);
    const cropW = vW / z;
    const cropH = vH / z;
    const sx = clamp((vW - cropW) / 2, 0, vW - cropW);
    const sy = clamp((vH - cropH) / 2, 0, vH - cropH);

    ctx.save();
    if (mirrorX) {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, outW, outH);
    ctx.restore();

    this.writeIdx = (this.writeIdx + 1) % this.maxFrames;
  }

  /**
   * Encodes buffered canvases to JPEG data URLs ONLY when shutter is actually pressed.
   */
  public encodeSnapshot(): string[] {
    if (this.frames.length === 0) return [];
    const ordered: HTMLCanvasElement[] = [];
    const len = this.frames.length;
    for (let i = 0; i < len; i++) {
      const idx = (this.writeIdx + i) % len;
      if (this.frames[idx]) ordered.push(this.frames[idx]);
    }
    return ordered.map((c) => c.toDataURL('image/jpeg', 0.72));
  }

  public clear(): void {
    this.frames = [];
    this.writeIdx = 0;
  }
}

/**
 * Captures post-shutter motion frames without blocking live preview.
 */
export async function capturePostShutterLiveFrames(
  video: HTMLVideoElement,
  digitalZoom: number,
  mirrorX: boolean,
  count = 5,
  intervalMs = 80
): Promise<string[]> {
  const buf = new LivePhotoRingBuffer(count);
  for (let i = 0; i < count; i++) {
    buf.pushFrame(video, digitalZoom, mirrorX);
    if (i < count - 1) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
  return buf.encodeSnapshot();
}

export async function exportLivePhotoVideoBlob(
  frames: string[],
  fps = 10
): Promise<{ blob: Blob; ext: string }> {
  if (frames.length === 0) {
    throw new Error('No Live Photo frames available.');
  }

  const images = await Promise.all(
    frames.map(
      (src) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('Failed to decode Live frame'));
          img.src = src;
        })
    )
  );

  const w = images[0].naturalWidth || 480;
  const h = images[0].naturalHeight || 360;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const stream = canvas.captureStream(fps);
  const mimeCandidates = [
    'video/mp4;codecs=avc1',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const chosenMime =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

  const recorder = new MediaRecorder(
    stream,
    chosenMime
      ? { mimeType: chosenMime, videoBitsPerSecond: 2_500_000 }
      : { videoBitsPerSecond: 2_500_000 }
  );

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const donePromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: chosenMime || 'video/webm' }));
    };
  });

  recorder.start();
  const stepMs = Math.round(1000 / fps);
  for (let i = 0; i < images.length; i++) {
    ctx.drawImage(images[i], 0, 0, w, h);
    await new Promise((r) => setTimeout(r, stepMs));
  }
  await new Promise((r) => setTimeout(r, 240));
  recorder.stop();

  const blob = await donePromise;
  const ext = chosenMime.includes('mp4') ? 'mp4' : 'webm';
  return { blob, ext };
}
