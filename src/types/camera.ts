export type CameraMode = 'photo' | 'portrait' | 'night' | 'video' | 'macro' | 'pro';

export type PhotographicStyleId =
  | 'standard'
  | 'rich-contrast'
  | 'vibrant'
  | 'warm'
  | 'cool'
  | 'cinema'
  | 'film-noir';

export type SceneType =
  | 'balanced'
  | 'low-light'
  | 'backlit-hdr'
  | 'portrait-skin'
  | 'landscape-sky'
  | 'macro-detail'
  | 'high-contrast';

export type UiLanguage = 'en' | 'ur';

export interface PhotonicGradeParams {
  exposureEv: number; // -1.5 to +1.5
  highlightRecovery: number; // 0 to 1
  shadowLift: number; // 0 to 1
  contrast: number; // -0.3 to +0.45
  clarity: number; // 0 to 1 (local micro-contrast / Deep Fusion texture)
  sharpness: number; // 0 to 1.35
  denoise: number; // 0 to 1
  warmth: number; // -0.35 to +0.35
  tint: number; // -0.2 to +0.2
  vibrance: number; // -0.2 to +0.5
  portraitBlur: number; // 0 to 1
  portraitFStop: number; // 1.4 to 8.0
}

export interface HardwareCapabilities {
  supportsZoom: boolean;
  minZoom: number;
  maxZoom: number;
  zoomStep: number;
  supportsExposureComp: boolean;
  minExposure: number;
  maxExposure: number;
  supportsTorch: boolean;
  supportsFocusMode: boolean;
  focusModes: string[];
  supportsWhiteBalance: boolean;
  whiteBalanceModes: string[];
  maxWidth: number;
  maxHeight: number;
  deviceLabel: string;
}

export interface LiveSceneTelemetry {
  scene: SceneType;
  meanLuma: number;
  shadowClipPct: number;
  highlightClipPct: number;
  dynamicRangeScore: number;
  colorTempKelvin: number;
  sharpnessScore: number;
  skinToneRatio: number;
  histogram: number[];
  recommendedParams: PhotonicGradeParams;
  autoSummaryEn: string;
  autoSummaryUr: string;
}

export interface CapturedPhotoItem {
  id: string;
  createdAt: number;
  rawDataUrl: string;
  enhancedDataUrl: string;
  liveFrames?: string[]; // Ring-buffered motion frames for iPhone-style Live Photo playback
  liveFps?: number;
  width: number;
  height: number;
  zoomFactor: number;
  mode: CameraMode;
  styleId: PhotographicStyleId;
  scene: SceneType;
  burstFramesUsed: number;
  processingMs: number;
  aiEnhanced: boolean;
  aiNoteEn?: string;
  aiNoteUr?: string;
  gradeParams: PhotonicGradeParams;
}

export interface PhotographicStylePreset {
  id: PhotographicStyleId;
  nameEn: string;
  nameUr: string;
  toneBias: number;
  warmthBias: number;
  vibranceBias: number;
  contrastBias: number;
  swatchHex: string;
}
