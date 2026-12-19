import { processPhotonicBuffer, type FocusRegion } from './photonicCore';
import type { PhotonicGradeParams } from '../types/camera';

interface PendingJob {
  resolve: (data: Uint8ClampedArray) => void;
  reject: (err: Error) => void;
  timerId: number;
}

let workerInstance: Worker | null = null;
let workerFailed = false;
let jobCounter = 0;
const pendingJobs = new Map<number, PendingJob>();

function getWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;

  try {
    const w = new Worker(
      new URL('../workers/photonicWorker.ts', import.meta.url),
      { type: 'module' }
    );
    w.onmessage = (
      ev: MessageEvent<{ id: number; ok: boolean; outBuffer?: ArrayBuffer; error?: string }>
    ) => {
      const { id, ok, outBuffer, error } = ev.data;
      const job = pendingJobs.get(id);
      if (!job) return;
      window.clearTimeout(job.timerId);
      pendingJobs.delete(id);
      if (ok && outBuffer) {
        job.resolve(new Uint8ClampedArray(outBuffer));
      } else {
        job.reject(new Error(error || 'Photonic worker error'));
      }
    };
    w.onerror = () => {
      workerFailed = true;
      workerInstance = null;
      for (const [, job] of pendingJobs) {
        window.clearTimeout(job.timerId);
        job.reject(new Error('Worker crashed'));
      }
      pendingJobs.clear();
    };
    workerInstance = w;
    return w;
  } catch {
    workerFailed = true;
    return null;
  }
}

export async function runPhotonicPipelineAsync(options: {
  srcData: Uint8ClampedArray;
  bokehData: Uint8ClampedArray | null;
  clarityData: Uint8ClampedArray | null;
  width: number;
  height: number;
  auxWidth?: number;
  auxHeight?: number;
  params: PhotonicGradeParams;
  focusPoint: FocusRegion;
  isNightMode?: boolean;
}): Promise<Uint8ClampedArray> {
  const {
    srcData,
    bokehData,
    clarityData,
    width,
    height,
    auxWidth,
    auxHeight,
    params,
    focusPoint,
    isNightMode = false,
  } = options;
  const worker = getWorker();

  const runSync = () =>
    processPhotonicBuffer({
      srcData,
      bokehData,
      clarityData,
      width,
      height,
      auxWidth,
      auxHeight,
      params,
      focusPoint,
      isNightMode,
    });

  if (!worker) {
    await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
    return runSync();
  }

  const id = ++jobCounter;
  const srcCopy = srcData.slice().buffer;
  const bokehCopy = bokehData ? bokehData.slice().buffer : null;
  const clarityCopy = clarityData ? clarityData.slice().buffer : null;
  const transferables: Transferable[] = [srcCopy];
  if (bokehCopy) transferables.push(bokehCopy);
  if (clarityCopy) transferables.push(clarityCopy);

  try {
    return await new Promise<Uint8ClampedArray>((resolve, reject) => {
      const timerId = window.setTimeout(() => {
        if (!pendingJobs.has(id)) return;
        pendingJobs.delete(id);
        workerFailed = true;
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        workerInstance = null;
        reject(new Error('Worker timed out'));
      }, 5500);

      pendingJobs.set(id, { resolve, reject, timerId });
      worker.postMessage(
        {
          id,
          srcBuffer: srcCopy,
          bokehBuffer: bokehCopy,
          clarityBuffer: clarityCopy,
          width,
          height,
          auxWidth,
          auxHeight,
          params,
          focusPoint,
          isNightMode,
        },
        transferables
      );
    });
  } catch {
    // Seamless main-thread fallback if Android WebView worker hangs or fails
    await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
    return runSync();
  }
}
