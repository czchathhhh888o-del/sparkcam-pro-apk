export interface RecordedVideoClip {
  blob: Blob;
  url: string;
  mimeType: string;
  ext: string;
  durationSec: number;
  width: number;
  height: number;
  sizeMb: number;
}

const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm',
];

export function selectBestVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const m of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // ignore unsupported query
    }
  }
  return '';
}

export class ProVideoRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private startedAt = 0;
  private pausedAccumMs = 0;
  private pauseStartedAt = 0;
  private mimeType = '';
  private audioStream: MediaStream | null = null;
  private videoWidth = 1920;
  private videoHeight = 1080;

  public async start(options: {
    videoStream: MediaStream;
    includeAudio: boolean;
    highBitrate?: boolean;
    videoWidth: number;
    videoHeight: number;
  }): Promise<void> {
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('Video recording is not supported in this browser.');
    }

    this.chunks = [];
    this.pausedAccumMs = 0;
    this.pauseStartedAt = 0;
    this.videoWidth = options.videoWidth || 1920;
    this.videoHeight = options.videoHeight || 1080;

    const tracks: MediaStreamTrack[] = [...options.videoStream.getVideoTracks()];

    if (options.includeAudio && navigator.mediaDevices?.getUserMedia) {
      try {
        this.audioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        tracks.push(...this.audioStream.getAudioTracks());
      } catch {
        // Continue silent video recording if mic permission denied
        this.audioStream = null;
      }
    }

    const combined = new MediaStream(tracks);
    this.mimeType = selectBestVideoMimeType();
    const bps = options.highBitrate ? 12_000_000 : 8_000_000;

    const rec = new MediaRecorder(
      combined,
      this.mimeType
        ? { mimeType: this.mimeType, videoBitsPerSecond: bps }
        : { videoBitsPerSecond: bps }
    );

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    this.recorder = rec;
    this.startedAt = performance.now();
    rec.start(250);
  }

  public pause(): void {
    if (this.recorder && this.recorder.state === 'recording') {
      this.recorder.pause();
      this.pauseStartedAt = performance.now();
    }
  }

  public resume(): void {
    if (this.recorder && this.recorder.state === 'paused') {
      if (this.pauseStartedAt > 0) {
        this.pausedAccumMs += performance.now() - this.pauseStartedAt;
        this.pauseStartedAt = 0;
      }
      this.recorder.resume();
    }
  }

  public async stop(): Promise<RecordedVideoClip> {
    const rec = this.recorder;
    if (!rec) {
      throw new Error('No active recording');
    }

    const now = performance.now();
    const activePause =
      this.pauseStartedAt > 0 ? now - this.pauseStartedAt : 0;
    const durationSec = Math.max(
      0.2,
      (now - this.startedAt - this.pausedAccumMs - activePause) / 1000
    );

    const blob = await new Promise<Blob>((resolve) => {
      rec.onstop = () => {
        const finalType = this.mimeType || rec.mimeType || 'video/webm';
        resolve(new Blob(this.chunks, { type: finalType }));
      };
      if (rec.state !== 'inactive') {
        rec.stop();
      } else {
        const finalType = this.mimeType || rec.mimeType || 'video/webm';
        resolve(new Blob(this.chunks, { type: finalType }));
      }
    });

    if (this.audioStream) {
      for (const t of this.audioStream.getTracks()) t.stop();
      this.audioStream = null;
    }
    this.recorder = null;
    this.chunks = [];

    const finalMime = blob.type || this.mimeType || 'video/webm';
    const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
    const url = URL.createObjectURL(blob);

    return {
      blob,
      url,
      mimeType: finalMime,
      ext,
      durationSec,
      width: this.videoWidth,
      height: this.videoHeight,
      sizeMb: Math.round((blob.size / (1024 * 1024)) * 100) / 100,
    };
  }

  public cancel(): void {
    try {
      if (this.recorder && this.recorder.state !== 'inactive') {
        this.recorder.stop();
      }
    } catch {
      // ignore
    }
    if (this.audioStream) {
      for (const t of this.audioStream.getTracks()) t.stop();
      this.audioStream = null;
    }
    this.recorder = null;
    this.chunks = [];
  }
}
