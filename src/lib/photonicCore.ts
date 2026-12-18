import type { PhotonicGradeParams } from '../types/camera';

export interface FocusRegion {
  x: number;
  y: number;
  /** Optional normalized ellipse radii for face-aware portrait bokeh */
  rx?: number;
  ry?: number;
}

export interface PhotonicCoreInput {
  srcData: Uint8ClampedArray;
  bokehData: Uint8ClampedArray | null;
  clarityData: Uint8ClampedArray | null;
  width: number;
  height: number;
  params: PhotonicGradeParams;
  focusPoint: FocusRegion;
  isNightMode?: boolean;
}

function clampVal(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Samples a fast histogram of the raw sensor image to measure black/white haze.
 * Returns gentle auto-dehaze anchors that cure flat/milky Android photos cleanly.
 */
function measureAutoDehazeLevels(
  srcData: Uint8ClampedArray,
  isNightMode: boolean
): { blackPt: number; invSpan: number; meanLuma: number } {
  const hist = new Uint32Array(256);
  const len = srcData.length;
  const step = 64; // every 16th pixel (<0.5ms)
  let total = 0;
  let sum = 0;
  for (let i = 0; i < len; i += step) {
    const l = (srcData[i] * 54 + srcData[i + 1] * 183 + srcData[i + 2] * 19) >> 8;
    hist[l]++;
    sum += l;
    total++;
  }
  if (total < 100) return { blackPt: 0, invSpan: 1 / 255, meanLuma: 120 };

  const meanLuma = sum / total;
  const lowTarget = total * (isNightMode ? 0.008 : 0.018);
  const highTarget = total * 0.99;
  let acc = 0;
  let pLow = 0;
  let pHigh = 255;

  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= lowTarget) {
      pLow = i;
      break;
    }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= highTarget) {
      pHigh = i;
      break;
    }
  }

  const blackPt = Math.min(isNightMode ? 10 : 22, Math.max(0, pLow - 2));
  const whitePt = Math.max(222, Math.min(255, pHigh + 2));
  const span = Math.max(185, whitePt - blackPt);
  return { blackPt, invSpan: 1 / span, meanLuma };
}

/**
 * Filmic Smart HDR Tone LUT:
 * - Rich, deep OLED blacks (never washed-out grey)
 * - Auto-balanced exposure tailored to actual frame luminance
 * - Smooth highlight shoulder preserving blue skies & bright sunlight texture
 */
export function buildLuminanceToneLut(
  params: PhotonicGradeParams,
  isNightMode = false,
  blackPt = 0,
  invSpan = 1 / 255,
  autoMeanLuma = 120
): Float32Array {
  const lut = new Float32Array(256);

  // Subtle adaptive brightness lift if the real frame is genuinely underexposed
  const autoEvBias =
    autoMeanLuma < 92
      ? clampVal((92 - autoMeanLuma) / 170, 0, 0.34)
      : autoMeanLuma > 175
        ? -clampVal((autoMeanLuma - 175) / 180, 0, 0.24)
        : 0;

  const evGain = Math.pow(
    2,
    clampVal(params.exposureEv + autoEvBias, -1.0, 1.0) * 0.44
  );
  const shadowLiftAmt =
    clampVal(params.shadowLift, 0, 1) * (isNightMode ? 0.52 : 0.26);
  const highlightCompAmt = clampVal(params.highlightRecovery, 0, 1) * 0.32;
  const sCurveStrength =
    clampVal(params.contrast, -0.25, 0.48) * 0.65 + (isNightMode ? 0.1 : 0.16);

  for (let i = 0; i < 256; i++) {
    let x = clampVal((i - blackPt) * invSpan, 0, 1);

    if (evGain !== 1) {
      const scaled = x * evGain;
      // Filmic soft roll-off above 0.80 so bright skin/clouds never clip flat
      x = scaled / (1 + Math.max(0, scaled - 0.8) * 0.48);
      x = clampVal(x, 0, 1);
    }

    if (shadowLiftAmt > 0.005) {
      // Protect deep black anchor (0.0..0.05) so blacks stay rich & crisp
      const toeGuard = x < 0.05 ? x * 20 : 1;
      const liftMask =
        Math.sin(Math.pow(x, 0.78) * Math.PI) * Math.pow(1 - x, 1.9) * toeGuard;
      x = clampVal(x + liftMask * shadowLiftAmt, 0, 1);
    }

    if (highlightCompAmt > 0.005 && x > 0.54) {
      const h = (x - 0.54) / 0.46;
      const roll = h * h * (1 - h * 0.24);
      x = clampVal(x - roll * highlightCompAmt * 0.4, 0, 1);
    }

    if (Math.abs(sCurveStrength) > 0.005) {
      const smooth = x * x * (3 - 2 * x);
      x = clampVal(x + (smooth - x) * sCurveStrength, 0, 1);
    }

    lut[i] = x * 255;
  }

  return lut;
}

/**
 * Studio-Grade Flagship Photonic Engine (Runs off-thread in Web Worker):
 * 1. Bilateral 3x3 edge-preserving luminance + chroma denoise (silky skin/sky/walls, zero blur on eyes/hair!)
 * 2. True Adaptive Local Tone Mapping (Apple Smart HDR illumination-map shadow/highlight balancing!)
 * 3. Dual-Scale Deep Fusion Clarity + Anti-Halo Coring Micro-Sharpening
 * 4. Filmic Color Science (neutral whites, velvety OLED blacks, healthy skin glow, rich skies & foliage)
 * 5. Optical Portrait Bokeh with luminous highlight orbs & subtle subject separation pop
 */
export function processPhotonicBuffer(input: PhotonicCoreInput): Uint8ClampedArray {
  const {
    srcData,
    bokehData,
    clarityData,
    width: w,
    height: h,
    params,
    focusPoint,
    isNightMode = false,
  } = input;
  const dst = new Uint8ClampedArray(srcData.length);

  const { blackPt, invSpan, meanLuma } = measureAutoDehazeLevels(
    srcData,
    isNightMode
  );
  const toneLut = buildLuminanceToneLut(
    params,
    isNightMode,
    blackPt,
    invSpan,
    meanLuma
  );

  const warm = clampVal(params.warmth, -0.28, 0.28);
  const tint = clampVal(params.tint, -0.18, 0.18);
  const rGain = 1 + warm * 0.24 + tint * 0.08;
  const gGain = 1 - tint * 0.12;
  const bGain = 1 - warm * 0.24 + tint * 0.08;

  const sharpAmt = clampVal(params.sharpness, 0, 1) * 0.68;
  const clarityAmt = clampVal(params.clarity, 0, 0.95) * 0.44;
  const denoiseStrength = clampVal(params.denoise, 0, 1);
  const lumaDnMix = denoiseStrength * (isNightMode ? 0.56 : 0.34);
  const chromaDnMix = denoiseStrength * (isNightMode ? 0.82 : 0.56);
  const vibranceAmt = clampVal(params.vibrance, -1.0, 0.55);
  const isMono = vibranceAmt <= -0.92;
  const useVib = !isMono;
  const useBokeh = Boolean(bokehData && params.portraitBlur > 0.06);
  const useClarity = Boolean(clarityData);

  // Adaptive bilateral threshold scales cleanly with noise level
  const bilatSigma = isNightMode ? 22 : 14 + denoiseStrength * 8;
  const invBilatSigma = 1 / bilatSigma;

  const fx = focusPoint.x * w;
  const fy = focusPoint.y * h;
  const faceRx = focusPoint.rx
    ? Math.max(w * 0.16, focusPoint.rx * w * 1.45)
    : Math.hypot(w, h) * 0.2;
  const faceRy = focusPoint.ry
    ? Math.max(h * 0.22, focusPoint.ry * h * 1.75)
    : Math.hypot(w, h) * 0.26;
  const invRx = 1 / faceRx;
  const invRy = 1 / faceRy;

  const stride = w * 4;
  const maxRow = h - 1;
  const maxCol = w - 1;

  for (let y = 0; y < h; y++) {
    const row = y * stride;
    const rowUp = (y > 0 ? y - 1 : 0) * stride;
    const rowDn = (y < maxRow ? y + 1 : maxRow) * stride;
    const dyNorm = (y - fy) * invRy;
    const dy2 = dyNorm * dyNorm;

    for (let x = 0; x < w; x++) {
      const x4 = x * 4;
      const i = row + x4;
      const xL = x > 0 ? x4 - 4 : 0;
      const xR = x < maxCol ? x4 + 4 : maxCol * 4;

      let r = srcData[i];
      let g = srcData[i + 1];
      let b = srcData[i + 2];

      let subjectPop = 1.0;
      if (useBokeh && bokehData) {
        const dxNorm = (x - fx) * invRx;
        const ellipDist = Math.sqrt(dxNorm * dxNorm + dy2);
        if (ellipDist > 0.92) {
          let m = (ellipDist - 0.92) / 1.02;
          if (m > 1) m = 1;
          const blurMix = m * m * (3 - 2 * m) * params.portraitBlur * 0.92;
          if (blurMix > 0.01) {
            const brkR = bokehData[i];
            const brkG = bokehData[i + 1];
            const brkB = bokehData[i + 2];
            const bLuma = 0.2126 * brkR + 0.7152 * brkG + 0.0722 * brkB;
            const orbGlow = bLuma > 180 ? 1 + (bLuma - 180) * 0.0028 : 1;
            const inv = 1 - blurMix;
            r = r * inv + brkR * orbGlow * blurMix;
            g = g * inv + brkG * orbGlow * blurMix;
            b = b * inv + brkB * orbGlow * blurMix;
          }
        } else {
          // Subtle subject separation pop (matches iPhone Portrait lighting)
          subjectPop = 1.05;
        }
      }

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      // Fast 4-neighbor edge-preserving Bilateral filter (smooth walls/skin, razor-sharp edges!)
      const uR = srcData[rowUp + x4];
      const uG = srcData[rowUp + x4 + 1];
      const uB = srcData[rowUp + x4 + 2];
      const dR = srcData[rowDn + x4];
      const dG = srcData[rowDn + x4 + 1];
      const dB = srcData[rowDn + x4 + 2];
      const lR = srcData[row + xL];
      const lG = srcData[row + xL + 1];
      const lB = srcData[row + xL + 2];
      const rtR = srcData[row + xR];
      const rtG = srcData[row + xR + 1];
      const rtB = srcData[row + xR + 2];

      const uL = 0.2126 * uR + 0.7152 * uG + 0.0722 * uB;
      const dL = 0.2126 * dR + 0.7152 * dG + 0.0722 * dB;
      const lL = 0.2126 * lR + 0.7152 * lG + 0.0722 * lB;
      const rtL = 0.2126 * rtR + 0.7152 * rtG + 0.0722 * rtB;

      // Linear tent bilateral weights (much faster than Math.exp, nearly identical quality)
      const wu = Math.max(0, 1 - Math.abs(uL - luma) * invBilatSigma);
      const wd = Math.max(0, 1 - Math.abs(dL - luma) * invBilatSigma);
      const wl = Math.max(0, 1 - Math.abs(lL - luma) * invBilatSigma);
      const wrt = Math.max(0, 1 - Math.abs(rtL - luma) * invBilatSigma);

      const wSum = 2 + wu + wd + wl + wrt;
      const invWSum = 1 / wSum;
      const bilatR = (r * 2 + uR * wu + dR * wd + lR * wl + rtR * wrt) * invWSum;
      const bilatG = (g * 2 + uG * wu + dG * wd + lG * wl + rtG * wrt) * invWSum;
      const bilatB = (b * 2 + uB * wu + dB * wd + lB * wl + rtB * wrt) * invWSum;
      const bilatLuma = 0.2126 * bilatR + 0.7152 * bilatG + 0.0722 * bilatB;

      // Clean isotropic 5-tap average for true fine unsharp detail mask
      const avgLuma = (luma * 4 + uL + dL + lL + rtL) * 0.125;

      // Shadow-aware clean chroma denoise (eliminates rainbow blotches completely!)
      const shadowW = luma < 155 ? 1.18 - luma * 0.0056 : 0.28;
      const cMix = clampVal(chromaDnMix * shadowW, 0, 0.88);
      const cInv = 1 - cMix;
      const cr = (r - luma) * cInv + (bilatR - bilatLuma) * cMix;
      const cg = (g - luma) * cInv + (bilatG - bilatLuma) * cMix;
      const cb = (b - luma) * cInv + (bilatB - bilatLuma) * cMix;

      // Clean edge-preserving luminance base (removes grainy speckling in flat regions)
      const baseLuma = luma * (1 - lumaDnMix * 0.65) + bilatLuma * (lumaDnMix * 0.65);

      // 1. Filmic Smart HDR Global Tone Curve
      const lIdx = baseLuma < 0 ? 0 : baseLuma > 255 ? 255 : baseLuma | 0;
      let mappedLuma = toneLut[lIdx] * subjectPop;

      // 2. True Adaptive Local Tone Mapping + Deep Fusion Clarity (using broad illumination map!)
      if (useClarity && clarityData) {
        const illuLuma =
          0.2126 * clarityData[i] +
          0.7152 * clarityData[i + 1] +
          0.0722 * clarityData[i + 2];

        // Rescue locally backlit dark subjects/faces WITHOUT washing out global blacks!
        if (illuLuma < 118 && baseLuma > 10) {
          const localShadowBoost =
            ((118 - illuLuma) / 118) * (isNightMode ? 0.22 : 0.16);
          const toe = baseLuma < 28 ? baseLuma / 28 : 1;
          mappedLuma += mappedLuma * localShadowBoost * toe;
        } else if (illuLuma > 178 && baseLuma > 140) {
          // Gently pull back hot skies / bright foreheads so texture stays crisp
          const localHiPull = ((illuLuma - 178) / 77) * 0.1;
          mappedLuma -= (mappedLuma - 135) * localHiPull;
        }

        // Broad local contrast / 3D Deep Fusion pop
        const midDiff = baseLuma - illuLuma;
        const midWeight = 1 - Math.abs(baseLuma - 128) * 0.0052;
        let clarityDelta =
          midDiff * clarityAmt * (midWeight > 0.28 ? midWeight : 0.28);
        if (clarityDelta > 24) clarityDelta = 24;
        else if (clarityDelta < -22) clarityDelta = -22;
        mappedLuma += clarityDelta;
      }

      // 3. Coring-thresholded fine micro-sharpening with soft halo clamp
      const hp = luma - avgLuma;
      const absHp = hp < 0 ? -hp : hp;
      let sharpDelta = 0;
      const coringThresh = isNightMode ? 2.8 : 1.5;
      if (absHp > coringThresh) {
        const edgeRamp =
          absHp > coringThresh + 5 ? 1 : (absHp - coringThresh) * 0.2;
        // Soft-compress very strong edges to prevent ugly white ringing halos
        const softHp = hp / (1 + absHp * 0.028);
        sharpDelta = softHp * sharpAmt * edgeRamp * 1.18;
        if (sharpDelta > 22) sharpDelta = 22;
        else if (sharpDelta < -22) sharpDelta = -22;
      }

      const finalLuma = mappedLuma + sharpDelta;
      const chromaScale =
        luma > 8 ? clampVal(mappedLuma / luma, 0.74, 1.5) : 1.0;

      if (isMono) {
        const monoR = finalLuma * (1 + warm * 0.08);
        const monoB = finalLuma * (1 - warm * 0.08);
        dst[i] = monoR < 0 ? 0 : monoR > 255 ? 255 : (monoR + 0.5) | 0;
        dst[i + 1] =
          finalLuma < 0 ? 0 : finalLuma > 255 ? 255 : (finalLuma + 0.5) | 0;
        dst[i + 2] = monoB < 0 ? 0 : monoB > 255 ? 255 : (monoB + 0.5) | 0;
        dst[i + 3] = 255;
        continue;
      }

      r = (finalLuma + cr * chromaScale) * rGain;
      g = (finalLuma + cg * chromaScale) * gGain;
      b = (finalLuma + cb * chromaScale) * bGain;

      // 4. Filmic micro-dimensionality (crisp cool depth in shadows, luminous warmth in sunlit areas)
      if (!isNightMode) {
        const lNorm = finalLuma * 0.0039215;
        if (lNorm < 0.34) {
          const coolStr = (0.34 - lNorm) * 0.036;
          b += finalLuma * coolStr;
          r -= finalLuma * coolStr * 0.48;
        } else if (lNorm > 0.64) {
          const warmStr = (lNorm - 0.64) * 0.034;
          r += finalLuma * warmStr;
          g += finalLuma * warmStr * 0.38;
          b -= finalLuma * warmStr * 0.52;
        }
      }

      // 5. Flagship Selective Color Science (lush skies & greens, glowing natural skin, clean whites)
      if (useVib) {
        const nr = r < 0 ? 0 : r > 255 ? 255 : r;
        const ng = g < 0 ? 0 : g > 255 ? 255 : g;
        const nb = b < 0 ? 0 : b > 255 ? 255 : b;
        const maxC = nr > ng ? (nr > nb ? nr : nb) : ng > nb ? ng : nb;
        const minC = nr < ng ? (nr < nb ? nr : nb) : ng < nb ? ng : nb;
        const sat = (maxC - minC) * 0.0039215;
        const avg = (nr + ng + nb) * 0.333333;

        const isSkin =
          nr > ng &&
          ng > nb &&
          nr - nb > 15 &&
          nr > 70 &&
          sat > 0.08 &&
          sat < 0.58;
        const isSky = nb > nr + 10 && nb > ng - 6 && finalLuma > 55;
        const isGreen = ng > nr + 5 && ng > nb + 5;

        let selectiveBoost = Math.max(0.1, vibranceAmt + 0.08);
        if (isSkin) {
          // Fresh luminous portrait skin tone without orange cast
          selectiveBoost *= 0.36;
          r += 2.6;
          g += 1.2;
          b -= 0.4;
        } else if (isSky) {
          selectiveBoost += 0.16;
          b += 1.5;
        } else if (isGreen) {
          selectiveBoost += 0.12;
        }

        const vibScale = selectiveBoost * (1 - sat * 0.7);
        r += (r - avg) * vibScale;
        g += (g - avg) * vibScale;
        b += (b - avg) * vibScale;
      }

      dst[i] = r < 0 ? 0 : r > 255 ? 255 : (r + 0.5) | 0;
      dst[i + 1] = g < 0 ? 0 : g > 255 ? 255 : (g + 0.5) | 0;
      dst[i + 2] = b < 0 ? 0 : b > 255 ? 255 : (b + 0.5) | 0;
      dst[i + 3] = 255;
    }
  }

  return dst;
}
