import { clamp } from './autoIntelligence';

/**
 * Circular ring buffer + canvas video encoder for iPhone-style Live Photos.
 * Records lightweight motion frames continuously while Live Photo mode is ON,
 * then stitches pre-shutter + post-shutter frames with the enhanced still anchor.
 */
export class LivePhotoRingBuffer {
  private frames: string[] = [];
  private maxFrames: number;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;

  constructor(maxFrames = 14) {
    this.maxFrames = maxFrames;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 480;
    this.canvas.height = 640;
    this.ctx = this.canvas.getContext('2d');
  }

  public pushFrame(
    video: HTMLVideoElement,
    digitalZoom: number,
    mirrorX = false,
    filterCss = 'none'
  ): void {
    if (!this.ctx || video.readyState < 2 || video.videoWidth === 0) return;

    const vW = video.videoWidth;
    const vH = video.videoHeight;
    const aspect = vW / vH;
    const targetLong = 640;
    const outW = vW >= vH ? targetLong : Math.round(targetLong * aspect);
    const outH = vW >= vH ? Math.round(targetLong / aspect) : targetLong;

    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }

    const z = Math.max(1, digitalZoom);
    const cropW = vW / z;
    const cropH = vH / z;
    const sx = clamp((vW - cropW) / 2, 0, vW - cropW);
    const sy = clamp((vH - cropH) / 2, 0, vH - cropH);

    this.ctx.save();
    this.ctx.filter = filterCss;
    if (mirrorX) {
      this.ctx.translate(outW, 0);
      this.ctx.scale(-1, 1);
    }
    this.ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, outW, outH);
    this.ctx.restore();

    const dataUrl = this.canvas.toDataURL('image/jpeg', 0.72);
    this.frames.push(dataUrl);
    if (this.frames.length > this.maxFrames) {
      this.frames.shift();
    }
  }

  public getSnapshot(): string[] {
    return [...this.frames];
  }

  public clear(): void {
    this.frames = [];
  }
}

/**
 * Captures additional post-shutter Live Photo frames right after the still burst
 * so the Live Photo smoothly animates before AND after the moment of capture.
 */
export async function capturePostShutterLiveFrames(
  video: HTMLVideoElement,
  digitalZoom: number,
  mirrorX: boolean,
  filterCss: string,
  count = 8,
  intervalMs = 65
): Promise<string[]> {
  const buf = new LivePhotoRingBuffer(count);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    buf.pushFrame(video, digitalZoom, mirrorX, filterCss);
    const snap = buf.getSnapshot();
    if (snap.length > 0) {
      out.push(snap[snap.length - 1]);
    }
    if (i < count - 1) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
  return out;
}

/**
 * Renders a Live Photo sequence of JPEG data URLs into a real downloadable WebM/MP4
 * video clip using HTMLCanvasElement.captureStream() + MediaRecorder.
 */
export async function exportLivePhotoVideoBlob(
  frames: string[],
  fps = 12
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

  const w = images[0].naturalWidth || 640;
  const h = images[0].naturalHeight || 480;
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
      ? { mimeType: chosenMime, videoBitsPerSecond: 3_000_000 }
      : { videoBitsPerSecond: 3_000_000 }
  );

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const donePromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(
        new Blob(chunks, { type: chosenMime || 'video/webm' })
      );
    };
  });

  recorder.start();

  // Play forward once with slight hold on center anchor frame
  const stepMs = Math.round(1000 / fps);
  for (let i = 0; i < images.length; i++) {
    ctx.drawImage(images[i], 0, 0, w, h);
    await new Promise((r) => setTimeout(r, stepMs));
  }
  // Hold final enhanced frame briefly like iPhone Live Photo
  await new Promise((r) => setTimeout(r, 280));
  recorder.stop();

  const blob = await donePromise;
  const ext = chosenMime.includes('mp4') ? 'mp4' : 'webm';
  return { blob, ext };
}
