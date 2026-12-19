import { processPhotonicBuffer, type FocusRegion } from '../lib/photonicCore';
import type { PhotonicGradeParams } from '../types/camera';

interface WorkerRequest {
  id: number;
  srcBuffer: ArrayBuffer;
  bokehBuffer: ArrayBuffer | null;
  clarityBuffer: ArrayBuffer | null;
  width: number;
  height: number;
  auxWidth?: number;
  auxHeight?: number;
  params: PhotonicGradeParams;
  focusPoint: FocusRegion;
  isNightMode: boolean;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const {
    id,
    srcBuffer,
    bokehBuffer,
    clarityBuffer,
    width,
    height,
    auxWidth,
    auxHeight,
    params,
    focusPoint,
    isNightMode,
  } = event.data;
  try {
    const out = processPhotonicBuffer({
      srcData: new Uint8ClampedArray(srcBuffer),
      bokehData: bokehBuffer ? new Uint8ClampedArray(bokehBuffer) : null,
      clarityData: clarityBuffer ? new Uint8ClampedArray(clarityBuffer) : null,
      width,
      height,
      auxWidth,
      auxHeight,
      params,
      focusPoint,
      isNightMode,
    });
    const outBuffer = out.buffer;
    (self as unknown as Worker).postMessage(
      { id, ok: true, outBuffer },
      [outBuffer]
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Worker processing failed',
    });
  }
};
