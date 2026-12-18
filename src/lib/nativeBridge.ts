export interface NativeCamera2Info {
  available: boolean;
  cameraCount: number;
  maxZoom: number;
  maxFps: number;
  sensorWidth: number;
  sensorHeight: number;
  hardwareLevel: string;
}

interface SparkNativeApi {
  isNativeAndroid?: () => boolean;
  saveMediaToGallery?: (dataUrlOrBase64: string, filename: string, mimeType: string) => boolean;
  getCamera2Info?: () => string;
}

function getBridge(): SparkNativeApi | null {
  const win = window as unknown as { SparkNative?: SparkNativeApi };
  return win.SparkNative ?? null;
}

export function isNativeAndroidApp(): boolean {
  try {
    return Boolean(getBridge()?.isNativeAndroid?.());
  } catch {
    return false;
  }
}

export function getNativeCamera2Info(): NativeCamera2Info | null {
  try {
    const raw = getBridge()?.getCamera2Info?.();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NativeCamera2Info;
    return parsed?.available ? parsed : null;
  } catch {
    return null;
  }
}

export function saveDataUrlToNativeGallery(
  dataUrl: string,
  filename: string,
  mimeType: string
): boolean {
  try {
    const fn = getBridge()?.saveMediaToGallery;
    if (!fn) return false;
    return Boolean(fn(dataUrl, filename, mimeType));
  } catch {
    return false;
  }
}

// Legacy exports kept for backward compatibility with AndroidOverlayPanel.tsx
export interface CanvasBoxBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeAndroidStatus {
  nativeAndroid: boolean;
  overlayGranted: boolean;
  accessibilityEnabled: boolean;
  overlayRunning: boolean;
}

export function readNativeStatus(): NativeAndroidStatus {
  const b = getBridge() as (SparkNativeApi & {
    hasOverlayPermission?: () => boolean;
    isAccessibilityEnabled?: () => boolean;
    isOverAppsOverlayRunning?: () => boolean;
  }) | null;
  return {
    nativeAndroid: isNativeAndroidApp(),
    overlayGranted: Boolean(b?.hasOverlayPermission?.()),
    accessibilityEnabled: Boolean(b?.isAccessibilityEnabled?.()),
    overlayRunning: Boolean(b?.isOverAppsOverlayRunning?.()),
  };
}

export function requestOverlayPermission(): void {
  const b = getBridge() as (SparkNativeApi & { requestOverlayPermission?: () => boolean }) | null;
  b?.requestOverlayPermission?.();
}

export function requestAccessibilityPermission(): void {
  const b = getBridge() as (SparkNativeApi & { requestAccessibilityPermission?: () => boolean }) | null;
  b?.requestAccessibilityPermission?.();
}

export function stopNativeOverlay(): void {
  const b = getBridge() as (SparkNativeApi & { stopOverAppsOverlay?: () => boolean }) | null;
  b?.stopOverAppsOverlay?.();
}

export function pushJobAndStartOverlay(
  _strokes: unknown[],
  _bounds: CanvasBoxBounds,
  _speedMode: number,
  _roundTimerSec = 10,
  _overlayConfig?: { scale: 'sm' | 'md' | 'lg'; opacity: number; compact: boolean },
  _parallelLines = 1
): boolean {
  const b = getBridge() as (SparkNativeApi & { startOverAppsOverlay?: () => boolean }) | null;
  return Boolean(b?.startOverAppsOverlay?.());
}
