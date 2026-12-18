import { PHOTOGRAPHIC_STYLES } from '../data/cameraCopy';
import type {
  CameraMode,
  LiveSceneTelemetry,
  PhotographicStyleId,
  PhotonicGradeParams,
  SceneType,
} from '../types/camera';

let analysisCanvas: HTMLCanvasElement | null = null;
let analysisCtx: CanvasRenderingContext2D | null = null;

function getAnalysisSurface(width: number, height: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!analysisCanvas) {
    analysisCanvas = document.createElement('canvas');
    analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (analysisCanvas.width !== width || analysisCanvas.height !== height) {
    analysisCanvas.width = width;
    analysisCanvas.height = height;
  }
  return analysisCtx;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function createDefaultGradeParams(mode: CameraMode, styleId: PhotographicStyleId): PhotonicGradeParams {
  const style = PHOTOGRAPHIC_STYLES.find((s) => s.id === styleId) ?? PHOTOGRAPHIC_STYLES[0];
  return {
    exposureEv: style.toneBias,
    highlightRecovery: mode === 'night' ? 0.45 : 0.62,
    shadowLift: mode === 'night' ? 0.68 : 0.34,
    contrast: 0.12 + style.contrastBias,
    clarity: mode === 'macro' ? 0.58 : 0.36,
    sharpness: mode === 'macro' ? 0.72 : 0.48,
    denoise: mode === 'night' ? 0.65 : 0.25,
    warmth: style.warmthBias,
    tint: 0.01,
    vibrance: 0.16 + style.vibranceBias,
    portraitBlur: mode === 'portrait' ? 0.72 : 0,
    portraitFStop: mode === 'portrait' ? 2.0 : 5.6,
  };
}

export function analyzeSourceFrame(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  mode: CameraMode,
  styleId: PhotographicStyleId,
  zoomFactor: number,
  manualEvOffset = 0
): LiveSceneTelemetry | null {
  const W = 96;
  const H = 72;
  const ctx = getAnalysisSurface(W, H);
  if (!ctx) return null;

  try {
    ctx.drawImage(source, 0, 0, W, H);
  } catch {
    return null;
  }

  const { data } = ctx.getImageData(0, 0, W, H);
  const totalPixels = W * H;
  const bins = new Array<number>(24).fill(0);

  let sumLuma = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let shadowClip = 0;
  let highlightClip = 0;
  let skinPixels = 0;
  let skyPixels = 0;
  let edgeEnergy = 0;

  const lumaGrid = new Float32Array(totalPixels);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lumaGrid[y * W + x] = luma;
      sumLuma += luma;
      sumR += r;
      sumG += g;
      sumB += b;

      if (luma < 20) shadowClip++;
      if (luma > 236) highlightClip++;

      const binIdx = Math.min(23, Math.floor((luma / 256) * 24));
      bins[binIdx]++;

      // Skin-tone heuristic (HSV/RGB ratios)
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      if (
        r > 85 &&
        g > 40 &&
        b > 20 &&
        maxC - minC > 14 &&
        Math.abs(r - g) > 12 &&
        r > g &&
        r > b
      ) {
        skinPixels++;
      }

      // Upper-half sky / outdoor blue detection
      if (y < H * 0.42 && b > r * 1.16 && b > 95) {
        skyPixels++;
      }
    }
  }

  // Central ROI Laplacian sharpness estimate
  const xStart = Math.floor(W * 0.2);
  const xEnd = Math.floor(W * 0.8);
  const yStart = Math.floor(H * 0.2);
  const yEnd = Math.floor(H * 0.8);
  let roiCount = 0;
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const c = lumaGrid[y * W + x];
      const lap =
        Math.abs(
          4 * c -
            lumaGrid[y * W + (x - 1)] -
            lumaGrid[y * W + (x + 1)] -
            lumaGrid[(y - 1) * W + x] -
            lumaGrid[(y + 1) * W + x]
        );
      edgeEnergy += lap;
      roiCount++;
    }
  }

  const meanLuma = sumLuma / totalPixels;
  const shadowClipPct = (shadowClip / totalPixels) * 100;
  const highlightClipPct = (highlightClip / totalPixels) * 100;
  const skinToneRatio = skinPixels / totalPixels;
  const skyRatio = skyPixels / (totalPixels * 0.42);
  const sharpnessScore = clamp(Math.round((edgeEnergy / Math.max(1, roiCount)) * 2.2), 10, 99);

  // Estimate color temperature from Gray-World R/B balance
  const avgR = sumR / totalPixels;
  const avgG = sumG / totalPixels;
  const avgB = Math.max(1, sumB / totalPixels);
  const rbRatio = avgR / avgB;
  // High R/B -> warm tungsten (~3000K); low R/B -> cool shade (~7000K)
  const colorTempKelvin = clamp(Math.round(5600 - (rbRatio - 1.05) * 2600), 2700, 7600);

  // Normalize histogram
  const maxBin = Math.max(1, ...bins);
  const histogram = bins.map((v) => v / maxBin);

  // Dynamic range score
  const dynamicRangeScore = clamp(
    Math.round(100 - shadowClipPct * 1.4 - highlightClipPct * 1.7),
    20,
    99
  );

  // Classify scene intelligently
  let scene: SceneType = 'balanced';
  if (mode === 'night' || meanLuma < 62) {
    scene = 'low-light';
  } else if (mode === 'macro') {
    scene = 'macro-detail';
  } else if (shadowClipPct > 18 && highlightClipPct > 8) {
    scene = 'backlit-hdr';
  } else if (mode === 'portrait' || skinToneRatio > 0.16) {
    scene = 'portrait-skin';
  } else if (skyRatio > 0.28 && meanLuma > 105) {
    scene = 'landscape-sky';
  } else if (shadowClipPct > 14 || highlightClipPct > 11) {
    scene = 'high-contrast';
  }

  // Compute adaptive iPhone Photonic parameters
  const style = PHOTOGRAPHIC_STYLES.find((s) => s.id === styleId) ?? PHOTOGRAPHIC_STYLES[0];
  const zoomBoost = clamp(Math.log10(Math.max(1, zoomFactor)) / Math.log10(50), 0, 1);

  let exposureEv = style.toneBias + manualEvOffset;
  if (meanLuma < 72) {
    exposureEv += clamp((72 - meanLuma) / 110, 0, 0.58);
  } else if (meanLuma > 188) {
    exposureEv -= clamp((meanLuma - 188) / 130, 0, 0.45);
  }
  exposureEv = clamp(exposureEv, -1.5, 1.5);

  const highlightRecovery = clamp(
    0.45 + highlightClipPct * 0.032 + (scene === 'backlit-hdr' ? 0.25 : 0),
    0.22,
    0.98
  );

  const shadowLift = clamp(
    0.24 + shadowClipPct * 0.022 + (scene === 'low-light' ? 0.36 : 0),
    0.12,
    0.88
  );

  // Neutralize harsh color cast while preserving natural warmth (Apple Photonic balance)
  const autoWarmthCorrection = clamp((1.04 - rbRatio) * 0.24, -0.18, 0.18);
  const autoTintCorrection = clamp(((avgR + avgB) * 0.5 - avgG) / 420, -0.08, 0.08);
  const warmth = clamp(autoWarmthCorrection + style.warmthBias, -0.35, 0.35);
  const tint = clamp(autoTintCorrection, -0.2, 0.2);

  // Zoom-aware sharpening & denoise (higher zoom = stronger edge crispness + chroma denoise)
  const denoise = clamp(
    (scene === 'low-light' ? 0.64 : 0.24) + zoomBoost * 0.5,
    0.12,
    0.95
  );
  const sharpness = clamp(
    (mode === 'macro' ? 0.78 : 0.52) + zoomBoost * 0.62 + (sharpnessScore < 42 ? 0.16 : 0),
    0.28,
    1.3
  );
  const clarity = clamp(
    (scene === 'portrait-skin' ? 0.28 : 0.44) + zoomBoost * 0.26,
    0.15,
    0.88
  );
  const contrast = clamp(
    0.1 + style.contrastBias + (scene === 'low-light' ? -0.04 : 0.04),
    -0.25,
    0.4
  );
  const vibrance = clamp(
    0.16 + style.vibranceBias + (scene === 'landscape-sky' ? 0.1 : 0) - (scene === 'portrait-skin' ? 0.05 : 0),
    -0.1,
    0.48
  );

  const recommendedParams: PhotonicGradeParams = {
    exposureEv,
    highlightRecovery,
    shadowLift,
    contrast,
    clarity,
    sharpness,
    denoise,
    warmth,
    tint,
    vibrance,
    portraitBlur: mode === 'portrait' ? 0.74 : 0,
    portraitFStop: mode === 'portrait' ? 2.0 : 5.6,
  };

  let autoSummaryEn = 'Balanced Smart HDR · True-to-life skin & sky';
  let autoSummaryUr = 'اسمارٹ ایچ ڈی آر متوازن · قدرتی رنگ اور شفاف روشنی';

  if (scene === 'low-light') {
    autoSummaryEn = 'Low Light detected · Boosting multi-frame shadow lift & denoise';
    autoSummaryUr = 'کم روشنی · نائٹ بوسٹ اور نوائز کلیننگ فعال';
  } else if (scene === 'backlit-hdr') {
    autoSummaryEn = 'Strong backlight · Recovering highlights & lifting foreground';
    autoSummaryUr = 'تیز بیک لائٹ · ہائی لائٹس محفوظ اور شیڈوز روشن';
  } else if (scene === 'portrait-skin') {
    autoSummaryEn = 'Subject detected · Protecting natural skin tones & soft depth';
    autoSummaryUr = 'چہرہ/سبجیکٹ شناخت · قدرتی اسکن ٹون اور گہرائی';
  } else if (scene === 'landscape-sky') {
    autoSummaryEn = 'Outdoor sky · Enhancing dynamic contrast & vivid blues';
    autoSummaryUr = 'آؤٹ ڈور منظر · آسمان اور قدرتی رنگوں میں نکھار';
  } else if (scene === 'macro-detail') {
    autoSummaryEn = 'Macro close-up · Maximizing micro-contrast & edge crispness';
    autoSummaryUr = 'میکرو کلوز اپ · باریک تفصیل اور شارپنس میں اضافہ';
  }

  if (zoomFactor >= 5) {
    autoSummaryEn = `${zoomFactor.toFixed(1)}× Super-Res active · Multi-frame detail lock`;
    autoSummaryUr = `${zoomFactor.toFixed(1)}× سپر ریزولوشن زوم · ملٹی فریم ڈیٹیل لاک`;
  }

  return {
    scene,
    meanLuma,
    shadowClipPct,
    highlightClipPct,
    dynamicRangeScore,
    colorTempKelvin,
    sharpnessScore,
    skinToneRatio,
    histogram,
    recommendedParams,
    autoSummaryEn,
    autoSummaryUr,
  };
}
