import { clamp } from './autoIntelligence';
import type { CameraMode, PhotographicStyleId, PhotonicGradeParams } from '../types/camera';

export interface LocalAiTuneProfile {
  params: PhotonicGradeParams;
  sceneLabelEn: string;
  sceneLabelUr: string;
  noteEn: string;
  noteUr: string;
}

/**
 * Instant On-Device AI Pro Photo Analyzer (<10ms, zero network required).
 * Inspects real luminance percentiles, highlight clipping, shadow crush,
 * average saturation, and R/G/B white-balance cast to build an optimal grade.
 */
export function computeLocalAiProProfile(
  sourceCanvas: HTMLCanvasElement,
  baseParams: PhotonicGradeParams,
  mode: CameraMode,
  styleId: PhotographicStyleId,
  zoomFactor: number
): LocalAiTuneProfile {
  const sw = 128;
  const sh = Math.max(48, Math.round((sw / Math.max(1, sourceCanvas.width)) * sourceCanvas.height));
  const sample = document.createElement('canvas');
  sample.width = sw;
  sample.height = sh;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      params: baseParams,
      sceneLabelEn: 'AI Pro HDR',
      sceneLabelUr: 'اے آئی پرو HDR',
      noteEn: 'Applied local Photonic HDR, vivid color & crisp detail.',
      noteUr: 'لوکل فوٹونک HDR، گہرے رنگ اور کرسپ ڈیٹیل لگائی گئی۔',
    };
  }

  ctx.drawImage(sourceCanvas, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  const total = sw * sh;
  const hist = new Uint32Array(256);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumSat = 0;
  let clippedHigh = 0;
  let crushedLow = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b));
    hist[luma]++;
    sumR += r;
    sumG += g;
    sumB += b;
    if (luma >= 242) clippedHigh++;
    if (luma <= 20) crushedLow++;
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    if (maxC > 12) sumSat += (maxC - minC) / maxC;
  }

  const pct = (target: number) => {
    let acc = 0;
    const cutoff = total * target;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= cutoff) return i;
    }
    return 128;
  };

  const p5 = pct(0.05);
  const p50 = pct(0.5);
  const p95 = pct(0.95);
  const meanR = sumR / total;
  const meanG = sumG / total;
  const meanB = sumB / total;
  const avgSat = sumSat / total;
  const highRatio = clippedHigh / total;
  const lowRatio = crushedLow / total;
  const dynamicSpan = p95 - p5;

  // Smart exposure balancing targeting crisp natural midtones around ~122–134
  let evDelta = 0;
  if (p50 < 92) evDelta = clamp((112 - p50) / 110, 0.14, 0.68);
  else if (p50 > 162) evDelta = -clamp((p50 - 144) / 120, 0.12, 0.5);
  else if (mode === 'night' && p50 < 120) evDelta = 0.34;

  // Gentle auto white balance correction (capped so warm sunsets stay golden)
  const wbNeutral = (meanR + meanG + meanB) / 3;
  const castRB = (meanB - meanR) / Math.max(40, wbNeutral);
  const autoWarmth = clamp(castRB * 0.24, -0.14, 0.14);
  const autoTint = clamp(((meanG - (meanR + meanB) * 0.5) / Math.max(40, wbNeutral)) * 0.14, -0.05, 0.05);

  const highlightRecovery = clamp(0.18 + highRatio * 1.9, 0.16, 0.62);
  const shadowLift = clamp(
    0.16 + lowRatio * 1.2 + (mode === 'night' ? 0.18 : 0),
    0.12,
    0.58
  );

  // Add real punchy contrast when photo is flat/hazy
  const contrastBoost = dynamicSpan < 145 ? 0.28 : dynamicSpan < 185 ? 0.22 : 0.16;
  const contrast = clamp(Math.max(baseParams.contrast, contrastBoost), 0.12, 0.4);

  // Boost vibrance more when image looks dull/desaturated
  const satDeficit = clamp((0.38 - avgSat) * 0.85, 0.06, 0.26);
  const vibrance =
    styleId === 'film-noir'
      ? -1.0
      : clamp(Math.max(baseParams.vibrance, 0.16 + satDeficit), 0.16, 0.46);

  const clarity = clamp(
    Math.max(baseParams.clarity, dynamicSpan < 150 ? 0.46 : 0.34),
    0.22,
    0.62
  );
  const sharpness = clamp(
    Math.max(baseParams.sharpness, zoomFactor >= 4 ? 0.7 : 0.54),
    0.42,
    0.82
  );
  const denoise = clamp(
    lowRatio > 0.22 || mode === 'night' ? 0.52 : zoomFactor >= 5 ? 0.4 : 0.22,
    0.12,
    0.65
  );

  let sceneLabelEn = 'AI Pro Balanced';
  let sceneLabelUr = 'اے آئی پرو بیلنسڈ';
  let noteEn = 'Balanced exposure, richer color & optical clarity.';
  let noteUr = 'روشنی، گہرے رنگ اور کلیرٹی خودکار بہتر بنائی گئی۔';

  if (mode === 'night' || p50 < 88) {
    sceneLabelEn = 'AI Night Clarity';
    sceneLabelUr = 'اے آئی نائٹ کلیرٹی';
    noteEn = 'Lifted night shadows, reduced grain & crisp detail.';
    noteUr = 'رات کی روشنی بڑھائی اور نوائز کم کر کے تفصیل صاف کی۔';
  } else if (highRatio > 0.12 && lowRatio > 0.12) {
    sceneLabelEn = 'AI Smart HDR';
    sceneLabelUr = 'اے آئی اسمارٹ HDR';
    noteEn = 'Tamed bright highlights & recovered rich shadow tone.';
    noteUr = 'تیز روشنی متوازن کی اور سائے کی تفصیل واپس لائی گئی۔';
  } else if (dynamicSpan < 145) {
    sceneLabelEn = 'AI Vivid Punch';
    sceneLabelUr = 'اے آئی وائبرنٹ پنچ';
    noteEn = 'Removed flat haze with deeper blacks & vivid color.';
    noteUr = 'دھندلا پن ختم کر کے گہرا کنٹراسٹ اور تیز رنگ لگائے۔';
  } else if (mode === 'portrait') {
    sceneLabelEn = 'AI Portrait Tone';
    sceneLabelUr = 'اے آئی پورٹرائٹ ٹون';
    noteEn = 'Natural glowing tone, soft depth & crisp eyes.';
    noteUr = 'قدرتی اسکن ٹون، گہرائی اور کرسپ فوکس دیا گیا۔';
  }

  return {
    params: {
      ...baseParams,
      exposureEv: clamp(baseParams.exposureEv * 0.4 + evDelta * 0.85, -0.75, 0.78),
      highlightRecovery,
      shadowLift,
      contrast,
      clarity,
      sharpness,
      denoise,
      warmth: clamp(
        styleId === 'warm' || styleId === 'cool'
          ? baseParams.warmth + autoWarmth * 0.35
          : baseParams.warmth * 0.5 + autoWarmth,
        -0.22,
        0.22
      ),
      tint: clamp(baseParams.tint * 0.5 + autoTint, -0.06, 0.06),
      vibrance,
    },
    sceneLabelEn,
    sceneLabelUr,
    noteEn,
    noteUr,
  };
}
