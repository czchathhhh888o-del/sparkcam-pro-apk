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
 * Detects a genuine human face using the hardware FaceDetector API when available.
 * Avoids unreliable color-based heuristics that false-trigger on warm walls or floor tiles.
 */
export async function detectPrimaryFace(
  video: HTMLVideoElement,
  mirrorX = false
): Promise<DetectedFaceBox | null> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const detector = getHardwareFaceDetector();
  if (!detector) return null;

  try {
    const faces = await detector.detect(video);
    if (faces.length === 0) return null;

    const best = faces.reduce((a, b) =>
      b.boundingBox.width * b.boundingBox.height >
      a.boundingBox.width * a.boundingBox.height
        ? b
        : a
    );
    const bb = best.boundingBox;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const w = bb.width / vw;
    const h = bb.height / vh;

    // Ignore degenerate full-screen or tiny noise detections
    if (w < 0.08 || h < 0.08 || w > 0.72 || h > 0.78) return null;

    let cx = (bb.x + bb.width / 2) / vw;
    if (mirrorX) cx = 1 - cx;

    return {
      cx: clamp(cx, 0.08, 0.92),
      cy: clamp((bb.y + bb.height / 2) / vh, 0.08, 0.92),
      w: clamp(w, 0.1, 0.72),
      h: clamp(h, 0.12, 0.78),
      isHardware: true,
    };
  } catch {
    return null;
  }
}
