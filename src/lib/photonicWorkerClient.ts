import { processPhotonicBuffer, type FocusRegion } from './photonicCore';
import type { PhotonicGradeParams } from '../types/camera';

interface PendingJob {
  resolve: (data: Uint8ClampedArray) => void;
  reject: (err: Error) => void;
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
    params,
    focusPoint,
    isNightMode = false,
  } = options;
  const worker = getWorker();

  if (!worker) {
    return processPhotonicBuffer({
      srcData,
      bokehData,
      clarityData,
      width,
      height,
      params,
      focusPoint,
      isNightMode,
    });
  }

  const id = ++jobCounter;
  const srcCopy = srcData.slice().buffer;
  const bokehCopy = bokehData ? bokehData.slice().buffer : null;
  const clarityCopy = clarityData ? clarityData.slice().buffer : null;
  const transferables: Transferable[] = [srcCopy];
  if (bokehCopy) transferables.push(bokehCopy);
  if (clarityCopy) transferables.push(clarityCopy);

  return new Promise<Uint8ClampedArray>((resolve, reject) => {
    pendingJobs.set(id, { resolve, reject });
    try {
      worker.postMessage(
        {
          id,
          srcBuffer: srcCopy,
          bokehBuffer: bokehCopy,
          clarityBuffer: clarityCopy,
          width,
          height,
          params,
          focusPoint,
          isNightMode,
        },
        transferables
      );
    } catch {
      pendingJobs.delete(id);
      resolve(
        processPhotonicBuffer({
          srcData,
          bokehData,
          clarityData,
          width,
          height,
          params,
          focusPoint,
          isNightMode,
        })
      );
    }
  });
}
