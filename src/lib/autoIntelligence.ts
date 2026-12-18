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
    highlightRecovery: mode === 'night' ? 0.35 : 0.45,
    shadowLift: mode === 'night' ? 0.58 : 0.28,
    contrast: 0.14 + style.contrastBias,
    clarity: mode === 'macro' ? 0.52 : mode === 'portrait' ? 0.24 : 0.38,
    sharpness: mode === 'macro' ? 0.68 : 0.52,
    denoise: mode === 'night' ? 0.66 : 0.28,
    warmth: style.warmthBias,
    tint: 0,
    vibrance: styleId === 'film-noir' ? -1.0 : 0.16 + style.vibranceBias,
    portraitBlur: mode === 'portrait' ? 0.72 : 0,
    portraitFStop: mode === 'portrait' ? 2.2 : 5.6,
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

      if (luma < 22) shadowClip++;
      if (luma > 236) highlightClip++;

      const binIdx = Math.min(23, Math.floor((luma / 256) * 24));
      bins[binIdx]++;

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

      if (y < H * 0.42 && b > r * 1.16 && b > 95) {
        skyPixels++;
      }
    }
  }

  // Central ROI sharpness metric
  const xStart = Math.floor(W * 0.2);
  const xEnd = Math.floor(W * 0.8);
  const yStart = Math.floor(H * 0.2);
  const yEnd = Math.floor(H * 0.8);
  let roiCount = 0;
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const c = lumaGrid[y * W + x];
      const lap = Math.abs(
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
  const sharpnessScore = clamp(Math.round((edgeEnergy / Math.max(1, roiCount)) * 2.1), 10, 99);

  // Estimate scene color temp for display only (NOT applied aggressively to distort grass/sky!)
  const avgR = sumR / totalPixels;
  const avgG = sumG / totalPixels;
  const avgB = Math.max(1, sumB / totalPixels);
  const rbRatio = avgR / avgB;
  const colorTempKelvin = clamp(Math.round(5500 - (rbRatio - 1.04) * 2400), 2800, 7400);

  const maxBin = Math.max(1, ...bins);
  const histogram = bins.map((v) => v / maxBin);

  const dynamicRangeScore = clamp(
    Math.round(100 - shadowClipPct * 1.2 - highlightClipPct * 1.5),
    24,
    99
  );

  let scene: SceneType = 'balanced';
  if (mode === 'night' || meanLuma < 58) {
    scene = 'low-light';
  } else if (mode === 'macro') {
    scene = 'macro-detail';
  } else if (shadowClipPct > 18 && highlightClipPct > 7) {
    scene = 'backlit-hdr';
  } else if (mode === 'portrait' || skinToneRatio > 0.16) {
    scene = 'portrait-skin';
  } else if (skyRatio > 0.28 && meanLuma > 105) {
    scene = 'landscape-sky';
  } else if (shadowClipPct > 14 || highlightClipPct > 10) {
    scene = 'high-contrast';
  }

  // Restrained, flagship-accurate auto-tuning (never destroys an already well-exposed shot!)
  const style = PHOTOGRAPHIC_STYLES.find((s) => s.id === styleId) ?? PHOTOGRAPHIC_STYLES[0];
  const zoomRatio = clamp((zoomFactor - 1) / 9, 0, 1);

  let exposureEv = style.toneBias + manualEvOffset;
  if (meanLuma < 80) {
    exposureEv += clamp((80 - meanLuma) / 140, 0, 0.42);
  } else if (meanLuma > 182) {
    exposureEv -= clamp((meanLuma - 182) / 160, 0, 0.35);
  }
  exposureEv = clamp(exposureEv, -1.2, 1.2);

  // Only compress highlights gently when bright areas actually risk clipping
  const highlightRecovery = clamp(
    0.25 + highlightClipPct * 0.03 + (scene === 'backlit-hdr' ? 0.22 : 0),
    0.15,
    0.78
  );

  // Lift shadows smoothly only when dark pixels actually need detail
  const shadowLift = clamp(
    0.16 + shadowClipPct * 0.02 + (scene === 'low-light' ? 0.32 : 0),
    0.1,
    0.75
  );

  // Trust the Tecno sensor's hardware AWB! Only apply tiny style warmth & ultra-gentle cast trim
  const subtleCastTrim =
    rbRatio > 1.32 || rbRatio < 0.78
      ? clamp((1.05 - rbRatio) * 0.08, -0.06, 0.06)
      : 0;
  const warmth = clamp(style.warmthBias + subtleCastTrim, -0.22, 0.22);
  const tint = 0;

  // Clean chroma denoise increases with zoom/low-light; sharpness stays natural & halo-free
  const denoise = clamp(
    (scene === 'low-light' ? 0.58 : 0.22) + zoomRatio * 0.35,
    0.12,
    0.82
  );
  const sharpness = clamp(
    (mode === 'macro' ? 0.68 : 0.52) + zoomRatio * 0.22,
    0.28,
    0.88
  );
  const clarity = clamp(
    (scene === 'portrait-skin' ? 0.24 : 0.4) + zoomRatio * 0.12,
    0.15,
    0.62
  );
  const contrast = clamp(
    0.14 + style.contrastBias + (scene === 'low-light' ? -0.02 : 0.05),
    -0.1,
    0.36
  );
  const vibrance =
    styleId === 'film-noir'
      ? -1.0
      : clamp(
          0.14 + style.vibranceBias + (scene === 'landscape-sky' ? 0.09 : 0) - (scene === 'portrait-skin' ? 0.03 : 0),
          0,
          0.42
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
    portraitBlur: mode === 'portrait' ? 0.68 : 0,
    portraitFStop: mode === 'portrait' ? 2.4 : 5.6,
  };

  let autoSummaryEn = 'Natural Smart HDR · Clean highlights & rich contrast';
  let autoSummaryUr = 'قدرتی اسمارٹ ایچ ڈی آر · شفاف لائٹس اور گہرے رنگ';

  if (scene === 'low-light') {
    autoSummaryEn = 'Low Light · Clean shadow lift & chroma noise reduction';
    autoSummaryUr = 'کم روشنی · صاف شیڈوز اور کلر نوائز ریموول';
  } else if (scene === 'backlit-hdr') {
    autoSummaryEn = 'Backlit HDR · Protecting bright sky & foreground detail';
    autoSummaryUr = 'بیک لائٹ HDR · آسمان اور چہرے کی تفصیل محفوظ';
  } else if (scene === 'portrait-skin') {
    autoSummaryEn = 'Portrait · Natural skin tones & soft optical separation';
    autoSummaryUr = 'پورٹرائٹ · قدرتی اسکن ٹون اور نرم بیک گراؤنڈ بلر';
  } else if (scene === 'landscape-sky') {
    autoSummaryEn = 'Scenic · Rich sky depth & balanced dynamic range';
    autoSummaryUr = 'منظر کشی · گہرا آسمان اور متوازن روشنی';
  } else if (scene === 'macro-detail') {
    autoSummaryEn = 'Macro · Fine edge detail with natural texture';
    autoSummaryUr = 'میکرو · باریک تفصیل اور قدرتی نکھار';
  }

  if (zoomFactor >= 3) {
    autoSummaryEn = `${zoomFactor.toFixed(1)}× Hybrid Zoom · Chroma cleanup & crisp edge lock`;
    autoSummaryUr = `${zoomFactor.toFixed(1)}× ہائبرڈ زوم · نوائز کلیننگ اور کرسپ ایج`;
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
