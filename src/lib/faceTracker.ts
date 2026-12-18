import { clamp } from './autoIntelligence';

export interface DetectedFaceBox {
  /** Normalized center X (0..1) */
  cx: number;
  /** Normalized center Y (0..1) */
  cy: number;
  /** Normalized width (0..1) */
  w: number;
  /** Normalized height (0..1) */
  h: number;
  /** Whether box came from hardware FaceDetector API */
  isHardware: boolean;
}

interface NativeFaceDetection {
  boundingBox: DOMRectReadOnly;
}

interface NativeFaceDetector {
  detect: (source: HTMLVideoElement) => Promise<NativeFaceDetection[]>;
}

let cachedDetector: NativeFaceDetector | null | undefined = undefined;
let tinyCanvas: HTMLCanvasElement | null = null;
let tinyCtx: CanvasRenderingContext2D | null = null;

function getHardwareFaceDetector(): NativeFaceDetector | null {
  if (cachedDetector !== undefined) return cachedDetector;
  const win = window as unknown as {
    FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => NativeFaceDetector;
  };
  if (typeof win.FaceDetector === 'function') {
    try {
      cachedDetector = new win.FaceDetector({
        fastMode: true,
        maxDetectedFaces: 2,
      });
      return cachedDetector;
    } catch {
      cachedDetector = null;
      return null;
    }
  }
  cachedDetector = null;
  return null;
}

/**
 * Lightweight skin-tone centroid fallback when hardware FaceDetector isn't exposed.
 * Runs on a tiny 80x60 canvas (<0.4ms on mobile CPU).
 */
function detectFaceBySkinCentroid(
  video: HTMLVideoElement,
  mirrorX: boolean
): DetectedFaceBox | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  if (!tinyCanvas) {
    tinyCanvas = document.createElement('canvas');
    tinyCanvas.width = 80;
    tinyCanvas.height = 60;
    tinyCtx = tinyCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!tinyCtx) return null;

  tinyCtx.drawImage(video, 0, 0, 80, 60);
  const data = tinyCtx.getImageData(0, 0, 80, 60).data;

  let sumX = 0;
  let sumY = 0;
  let minX = 80;
  let maxX = 0;
  let minY = 60;
  let maxY = 0;
  let count = 0;

  for (let y = 4; y < 56; y += 2) {
    for (let x = 6; x < 74; x += 2) {
      const i = (y * 80 + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // Broad natural skin-tone heuristic across light & deep tones
      if (r > 65 && g > 38 && b > 22 && r > g && g > b - 6 && r - b > 16) {
        const cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b;
        if (cb >= 77 && cb <= 128 && cr >= 132 && cr <= 176) {
          sumX += x;
          sumY += y;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          count++;
        }
      }
    }
  }

  // Require enough cohesive skin pixels (avoid random background patches)
  if (count < 24 || count > 520) return null;

  const avgX = sumX / count / 80;
  const avgY = sumY / count / 60;
  const bw = clamp((maxX - minX) / 80, 0.14, 0.58);
  const bh = clamp((maxY - minY) / 60, 0.18, 0.68);
  const cx = mirrorX ? 1 - avgX : avgX;

  return {
    cx: clamp(cx, 0.12, 0.88),
    cy: clamp(avgY, 0.12, 0.85),
    w: bw,
    h: bh,
    isHardware: false,
  };
}

/**
 * Detects the primary face for Auto-Focus lock & face-aware Portrait bokeh.
 */
export async function detectPrimaryFace(
  video: HTMLVideoElement,
  mirrorX = false
): Promise<DetectedFaceBox | null> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const detector = getHardwareFaceDetector();
  if (detector) {
    try {
      const faces = await detector.detect(video);
      if (faces.length > 0) {
        // Choose largest face near center
        const best = faces.reduce((a, b) =>
          b.boundingBox.width * b.boundingBox.height >
          a.boundingBox.width * a.boundingBox.height
            ? b
            : a
        );
        const bb = best.boundingBox;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        let cx = (bb.x + bb.width / 2) / vw;
        if (mirrorX) cx = 1 - cx;
        return {
          cx: clamp(cx, 0.08, 0.92),
          cy: clamp((bb.y + bb.height / 2) / vh, 0.08, 0.92),
          w: clamp(bb.width / vw, 0.1, 0.8),
          h: clamp(bb.height / vh, 0.12, 0.85),
          isHardware: true,
        };
      }
      return null;
    } catch {
      // Fallback below if browser rejects FaceDetector at runtime
    }
  }

  return detectFaceBySkinCentroid(video, mirrorX);
}
