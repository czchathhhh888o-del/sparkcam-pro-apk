import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Cpu,
  Disc,
  Flashlight,
  Github,
  Globe,
  Grid3X3,
  ImagePlus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  SwitchCamera,
  Timer,
  X,
} from 'lucide-react';
import {
  CAMERA_MODES,
  SCENE_LABELS,
  getCopy,
} from './data/cameraCopy';
import {
  analyzeSourceFrame,
  clamp,
  createDefaultGradeParams,
} from './lib/autoIntelligence';
import {
  LivePhotoRingBuffer,
  capturePostShutterLiveFrames,
} from './lib/livePhotoEngine';
import {
  applyPhotonicPipeline,
  canvasToDataUrl,
  captureBurstAndMerge,
  prepareCanvasFromDataUrl,
} from './lib/photonicEngine';
import { IntelligencePanel } from './components/camera/IntelligencePanel';
import { PhotoReviewModal } from './components/camera/PhotoReviewModal';
import { ZoomDialControl } from './components/camera/ZoomDialControl';
import { GitHubApkModal } from './components/studio/GitHubApkModal';
import type {
  CameraMode,
  CapturedPhotoItem,
  HardwareCapabilities,
  LiveSceneTelemetry,
  PhotographicStyleId,
  PhotonicGradeParams,
  UiLanguage,
} from './types/camera';

const GALLERY_STORAGE_KEY = 'sparkcam_pro_gallery_v2';
const LANG_STORAGE_KEY = 'sparkcam_pro_lang_v2';

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  zoom?: { min: number; max: number; step?: number };
  exposureCompensation?: { min: number; max: number; step?: number };
  torch?: boolean;
  focusMode?: string[];
  whiteBalanceMode?: string[];
}

function loadSavedGallery(): CapturedPhotoItem[] {
  try {
    const raw = localStorage.getItem(GALLERY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CapturedPhotoItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveGallerySafely(items: CapturedPhotoItem[]) {
  // Keep liveFrames only on newest 2 items to fit neatly in mobile localStorage quota
  let slice = items.slice(0, 8).map((item, idx) =>
    idx < 2 ? item : { ...item, liveFrames: undefined }
  );
  while (slice.length > 0) {
    try {
      localStorage.setItem(GALLERY_STORAGE_KEY, JSON.stringify(slice));
      return;
    } catch {
      if (slice[0]?.liveFrames) {
        slice = slice.map((item) => ({ ...item, liveFrames: undefined }));
      } else {
        slice = slice.slice(0, slice.length - 1);
      }
    }
  }
  try {
    localStorage.removeItem(GALLERY_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function App() {
  const [lang, setLang] = useState<UiLanguage>(() => {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      return saved === 'ur' ? 'ur' : 'en';
    } catch {
      return 'en';
    }
  });

  const [cameraState, setCameraState] = useState<
    'idle' | 'starting' | 'active' | 'denied' | 'error'
  >('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [capabilities, setCapabilities] = useState<HardwareCapabilities | null>(null);

  const [mode, setMode] = useState<CameraMode>('photo');
  const [styleId, setStyleId] = useState<PhotographicStyleId>('standard');
  const [zoom, setZoom] = useState<number>(1);
  const [torchOn, setTorchOn] = useState<boolean>(false);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [livePhotoEnabled, setLivePhotoEnabled] = useState<boolean>(true);
  const [timerSec, setTimerSec] = useState<0 | 3 | 10>(0);
  const [countdown, setCountdown] = useState<number | null>(null);

  const [autoIntelligence, setAutoIntelligence] = useState<boolean>(true);
  const [aiProGrade, setAiProGrade] = useState<boolean>(true);
  const [manualEvOffset, setManualEvOffset] = useState<number>(0);
  const [manualParams, setManualParams] = useState<PhotonicGradeParams>(() =>
    createDefaultGradeParams('photo', 'standard')
  );
  const [telemetry, setTelemetry] = useState<LiveSceneTelemetry | null>(null);

  const [focusBox, setFocusBox] = useState<{
    x: number;
    y: number;
    visible: boolean;
  }>({ x: 0.5, y: 0.5, visible: false });
  const [horizonDeg, setHorizonDeg] = useState<number | null>(null);

  const [captureStage, setCaptureStage] = useState<string | null>(null);
  const [shutterFlash, setShutterFlash] = useState<boolean>(false);
  const [photos, setPhotos] = useState<CapturedPhotoItem[]>(() => loadSavedGallery());
  const [reviewPhoto, setReviewPhoto] = useState<CapturedPhotoItem | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);
  const [apkModalOpen, setApkModalOpen] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const focusTimerRef = useRef<number | null>(null);
  const liveRingRef = useRef<LivePhotoRingBuffer | null>(null);

  const copy = useMemo(() => getCopy(lang), [lang]);

  useEffect(() => {
    if (!liveRingRef.current) {
      liveRingRef.current = new LivePhotoRingBuffer(12);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    saveGallerySafely(photos);
  }, [photos]);

  const showToast = useCallback((msg: string, ms = 3200) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((curr) => (curr === msg ? null : curr));
    }, ms);
  }, []);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) {
        t.stop();
      }
      streamRef.current = null;
    }
    trackRef.current = null;
  }, []);

  const startCamera = useCallback(
    async (targetFacing: 'environment' | 'user') => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState('error');
        setCameraError(
          lang === 'ur'
            ? 'یہ براؤزر ریل کیمرہ API سپورٹ نہیں کرتا۔ آپ گیلری سے فوٹو اپلوڈ کر کے کوالٹی بڑھا سکتے ہیں۔'
            : 'Camera API is unavailable in this browser context. You can still enhance any photo from your gallery.'
        );
        return;
      }

      stopCameraStream();
      liveRingRef.current?.clear();
      setCameraState('starting');
      setCameraError(null);
      setTorchOn(false);

      const candidateConstraints: MediaStreamConstraints[] = [
        {
          audio: false,
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 4096 },
            height: { ideal: 3072 },
            frameRate: { ideal: 30 },
          },
        },
        {
          audio: false,
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          },
        },
        {
          audio: false,
          video: { facingMode: targetFacing },
        },
        {
          audio: false,
          video: true,
        },
      ];

      let acquired: MediaStream | null = null;
      let lastErr: unknown = null;

      for (const constraints of candidateConstraints) {
        try {
          acquired = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!acquired) {
        const errName =
          lastErr && typeof lastErr === 'object' && 'name' in lastErr
            ? String((lastErr as { name: string }).name)
            : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraState('denied');
          setCameraError(
            lang === 'ur'
              ? 'کیمرہ کی اجازت نہیں ملی۔ براؤزر سیٹنگز سے کیمرہ Allow کریں یا گیلری سے تصویر چنیں۔'
              : 'Camera permission was denied. Allow camera access in your browser settings or upload a photo.'
          );
        } else {
          setCameraState('error');
          setCameraError(
            lang === 'ur'
              ? 'کیمرہ شروع نہیں ہو سکا۔ یقینی بنائیں کہ کوئی اور ایپ کیمرہ استعمال نہیں کر رہی۔'
              : 'Could not access hardware camera. Make sure no other app is locking the camera.'
          );
        }
        return;
      }

      streamRef.current = acquired;
      const track = acquired.getVideoTracks()[0] ?? null;
      trackRef.current = track;

      if (videoRef.current) {
        videoRef.current.srcObject = acquired;
        try {
          await videoRef.current.play();
        } catch {
          // autoplay handled via muted + playsInline
        }
      }

      if (track) {
        const caps = (
          typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}
        ) as ExtendedTrackCapabilities;
        const settings = typeof track.getSettings === 'function' ? track.getSettings() : {};

        setCapabilities({
          supportsZoom: Boolean(caps.zoom),
          minZoom: caps.zoom?.min ?? 1,
          maxZoom: caps.zoom?.max ?? 1,
          zoomStep: caps.zoom?.step ?? 0.1,
          supportsExposureComp: Boolean(caps.exposureCompensation),
          minExposure: caps.exposureCompensation?.min ?? -2,
          maxExposure: caps.exposureCompensation?.max ?? 2,
          supportsTorch: Boolean(caps.torch),
          supportsFocusMode: Array.isArray(caps.focusMode) && caps.focusMode.length > 0,
          focusModes: caps.focusMode ?? [],
          supportsWhiteBalance:
            Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.length > 0,
          whiteBalanceModes: caps.whiteBalanceMode ?? [],
          maxWidth: settings.width ?? 1920,
          maxHeight: settings.height ?? 1080,
          deviceLabel: track.label || 'Android Sensor',
        });

        try {
          const adv: Record<string, unknown> = {};
          if (caps.focusMode?.includes('continuous')) adv.focusMode = 'continuous';
          if (caps.whiteBalanceMode?.includes('continuous')) {
            adv.whiteBalanceMode = 'continuous';
          }
          if (Object.keys(adv).length > 0) {
            await track.applyConstraints({
              advanced: [adv as MediaTrackConstraintSet],
            });
          }
        } catch {
          // ignore unsupported continuous constraints
        }
      }

      setCameraState('active');
    },
    [lang, stopCameraStream]
  );

  useEffect(() => {
    void startCamera(facingMode);
    return () => {
      stopCameraStream();
    };
  }, [facingMode, startCamera, stopCameraStream]);

  // Electronic Horizon Level
  useEffect(() => {
    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof ev.gamma === 'number' && typeof ev.beta === 'number') {
        setHorizonDeg(clamp(Math.round(ev.gamma * 10) / 10, -45, 45));
      }
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => window.removeEventListener('deviceorientation', onOrientation);
  }, []);

  const maxHwZoom = capabilities?.supportsZoom ? capabilities.maxZoom : 1;
  const hwZoom = clamp(zoom, capabilities?.minZoom ?? 1, maxHwZoom);
  const digitalZoom = zoom >= 1 ? Math.max(1, zoom / hwZoom) : 1;

  // Live viewfinder CSS preview filter reflecting real-time Photonic auto-adjustments
  const livePreviewParams =
    autoIntelligence && telemetry ? telemetry.recommendedParams : manualParams;
  const liveBrightness = clamp(1 + livePreviewParams.exposureEv * 0.24, 0.72, 1.38);
  const liveContrast = clamp(1 + livePreviewParams.contrast * 0.45, 0.88, 1.28);
  const liveSaturate = clamp(1 + livePreviewParams.vibrance * 0.55, 0.85, 1.35);
  const liveSepia =
    livePreviewParams.warmth > 0 ? clamp(livePreviewParams.warmth * 0.35, 0, 0.14) : 0;
  const liveFilterCss = `brightness(${liveBrightness}) contrast(${liveContrast}) saturate(${liveSaturate}) sepia(${liveSepia})`;

  // Apply real hardware zoom & exposure compensation
  useEffect(() => {
    const track = trackRef.current;
    if (!track || cameraState !== 'active' || !capabilities) return;

    const adv: Record<string, unknown> = {};
    if (capabilities.supportsZoom) {
      adv.zoom = clamp(zoom, capabilities.minZoom, capabilities.maxZoom);
    }
    if (capabilities.supportsExposureComp) {
      const targetEv =
        autoIntelligence && telemetry
          ? telemetry.recommendedParams.exposureEv
          : manualEvOffset;
      adv.exposureCompensation = clamp(
        targetEv,
        capabilities.minExposure,
        capabilities.maxExposure
      );
    }
    if (Object.keys(adv).length > 0) {
      void track
        .applyConstraints({ advanced: [adv as MediaTrackConstraintSet] })
        .catch(() => {
          // ignore transient constraint rejections
        });
    }
  }, [
    zoom,
    capabilities,
    cameraState,
    autoIntelligence,
    telemetry?.recommendedParams.exposureEv,
    manualEvOffset,
  ]);

  // Continuous Scene Analysis + Telephoto Minimap (260ms)
  useEffect(() => {
    if (cameraState !== 'active') return;
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

      const nextTelemetry = analyzeSourceFrame(
        video,
        mode,
        styleId,
        zoom,
        manualEvOffset
      );
      if (nextTelemetry) {
        setTelemetry(nextTelemetry);
      }

      if (zoom >= 4.5 && pipCanvasRef.current) {
        const pip = pipCanvasRef.current;
        const pCtx = pip.getContext('2d');
        if (pCtx) {
          pCtx.drawImage(video, 0, 0, pip.width, pip.height);
        }
      }
    }, 260);

    return () => window.clearInterval(interval);
  }, [cameraState, mode, styleId, zoom, manualEvOffset]);

  // Continuous Live Photo Ring Buffer Recorder (~10fps while LIVE is enabled)
  useEffect(() => {
    if (cameraState !== 'active' || !livePhotoEnabled) return;
    const liveInterval = window.setInterval(() => {
      if (captureStage) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;
      liveRingRef.current?.pushFrame(
        video,
        digitalZoom,
        facingMode === 'user',
        liveFilterCss
      );
    }, 105);

    return () => window.clearInterval(liveInterval);
  }, [cameraState, livePhotoEnabled, captureStage, digitalZoom, facingMode, liveFilterCss]);

  useEffect(() => {
    setManualParams((prev) => ({
      ...createDefaultGradeParams(mode, styleId),
      exposureEv: clamp(manualEvOffset, -1.5, 1.5),
      portraitFStop: mode === 'portrait' ? prev.portraitFStop : 5.6,
    }));
  }, [mode, styleId, manualEvOffset]);

  async function handleToggleTorch() {
    const track = trackRef.current;
    if (!track || !capabilities?.supportsTorch) {
      showToast(
        lang === 'ur'
          ? 'اس لینس پر فلیش ٹارچ دستیاب نہیں ہے'
          : 'Hardware torch is not available on this lens'
      );
      return;
    }
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      showToast('Could not toggle hardware flash');
    }
  }

  function handleFlipCamera() {
    setZoom(1);
    liveRingRef.current?.clear();
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  }

  async function handleViewfinderTap(e: React.MouseEvent<HTMLDivElement>) {
    if (cameraState !== 'active') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = clamp((e.clientX - rect.left) / rect.width, 0.08, 0.92);
    const ny = clamp((e.clientY - rect.top) / rect.height, 0.08, 0.92);

    setFocusBox({ x: nx, y: ny, visible: true });
    if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      setFocusBox((prev) => ({ ...prev, visible: false }));
    }, 3200);

    const track = trackRef.current;
    if (track && capabilities?.supportsFocusMode) {
      try {
        if (capabilities.focusModes.includes('single-shot')) {
          await track.applyConstraints({
            advanced: [{ focusMode: 'single-shot' } as unknown as MediaTrackConstraintSet],
          });
        }
        if (capabilities.focusModes.includes('continuous')) {
          window.setTimeout(() => {
            void track
              .applyConstraints({
                advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
              })
              .catch(() => {});
          }, 600);
        }
      } catch {
        // ignore unsupported AF constraints
      }
    }
  }

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = zoom;
    }
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / Math.max(10, pinchStartDistRef.current);
      const nextZoom = clamp(
        Math.round(pinchStartZoomRef.current * ratio * 10) / 10,
        0.6,
        50
      );
      setZoom(nextZoom);
    }
  }

  function handleTouchEnd() {
    pinchStartDistRef.current = null;
  }

  const runPostCaptureEnhancement = useCallback(
    async (
      rawCanvas: HTMLCanvasElement,
      mergedCanvas: HTMLCanvasElement,
      burstFramesUsed: number,
      width: number,
      height: number,
      startTime: number,
      preLiveFrames: string[] = [],
      postLiveFrames: string[] = []
    ) => {
      const activeParams: PhotonicGradeParams =
        autoIntelligence && telemetry
          ? { ...telemetry.recommendedParams }
          : { ...manualParams };

      setCaptureStage(copy.enhancingPhotonic);
      // Yield 1 tick so UI feedback paints instantaneously before DSP loop
      await new Promise((r) => setTimeout(r, 0));

      let finalCanvas = applyPhotonicPipeline(mergedCanvas, activeParams, {
        x: focusBox.x,
        y: focusBox.y,
      });

      let usedParams = activeParams;
      let aiUsed = false;
      let aiNoteEn: string | undefined;
      let aiNoteUr: string | undefined;

      if (aiProGrade) {
        setCaptureStage(copy.enhancingAi);
        try {
          const previewW = Math.min(640, mergedCanvas.width);
          const previewH = Math.round(
            (previewW / mergedCanvas.width) * mergedCanvas.height
          );
          const previewCanvas = document.createElement('canvas');
          previewCanvas.width = previewW;
          previewCanvas.height = previewH;
          previewCanvas
            .getContext('2d')
            ?.drawImage(mergedCanvas, 0, 0, previewW, previewH);
          const previewDataUrl = previewCanvas.toDataURL('image/jpeg', 0.8);

          const res = await fetch('/api/camera/ai-enhance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: previewDataUrl,
              mimeType: 'image/jpeg',
              mode,
              zoomFactor: zoom,
              currentParams: activeParams,
            }),
          });

          if (res.ok) {
            const aiProfile = (await res.json()) as {
              exposureEv: number;
              highlightRecovery: number;
              shadowLift: number;
              contrast: number;
              clarity: number;
              sharpness: number;
              denoise: number;
              warmth: number;
              tint: number;
              vibrance: number;
              noteEn: string;
              noteUr: string;
            };
            usedParams = {
              ...activeParams,
              exposureEv: clamp(
                activeParams.exposureEv * 0.35 + aiProfile.exposureEv * 0.65,
                -1.3,
                1.3
              ),
              highlightRecovery: aiProfile.highlightRecovery,
              shadowLift: aiProfile.shadowLift,
              contrast: aiProfile.contrast,
              clarity: aiProfile.clarity,
              sharpness: Math.max(activeParams.sharpness, aiProfile.sharpness),
              denoise: Math.max(activeParams.denoise, aiProfile.denoise),
              warmth: aiProfile.warmth,
              tint: aiProfile.tint,
              vibrance: aiProfile.vibrance,
            };
            finalCanvas = applyPhotonicPipeline(mergedCanvas, usedParams, {
              x: focusBox.x,
              y: focusBox.y,
            });
            aiUsed = true;
            aiNoteEn = aiProfile.noteEn;
            aiNoteUr = aiProfile.noteUr;
          } else {
            const errBody = (await res.json().catch(() => ({}))) as { error?: string };
            if (errBody.error) {
              showToast(`Local Photonic applied (${errBody.error})`, 3600);
            }
          }
        } catch {
          // Offline fallback keeps crisp local Photonic output
        }
      }

      const rawDataUrl = canvasToDataUrl(rawCanvas, 0.9);
      const enhancedDataUrl = canvasToDataUrl(finalCanvas, 0.95);
      const elapsedMs = Math.round(performance.now() - startTime);

      // Build complete Live Photo sequence anchored on enhanced middle frame
      let combinedLiveFrames: string[] | undefined;
      if (preLiveFrames.length > 0 || postLiveFrames.length > 0) {
        const anchorCanvas = document.createElement('canvas');
        const lw = Math.min(640, finalCanvas.width);
        const lh = Math.round((lw / finalCanvas.width) * finalCanvas.height);
        anchorCanvas.width = lw;
        anchorCanvas.height = lh;
        anchorCanvas.getContext('2d')?.drawImage(finalCanvas, 0, 0, lw, lh);
        const anchorThumb = anchorCanvas.toDataURL('image/jpeg', 0.8);
        combinedLiveFrames = [
          ...preLiveFrames,
          anchorThumb,
          anchorThumb,
          ...postLiveFrames,
        ];
      }

      const newPhoto: CapturedPhotoItem = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
        rawDataUrl,
        enhancedDataUrl,
        liveFrames: combinedLiveFrames,
        liveFps: 11,
        width,
        height,
        zoomFactor: zoom,
        mode,
        styleId,
        scene: telemetry?.scene ?? 'balanced',
        burstFramesUsed,
        processingMs: elapsedMs,
        aiEnhanced: aiUsed,
        aiNoteEn:
          aiNoteEn ??
          (telemetry?.autoSummaryEn || 'Smart HDR 5 & multi-frame sharpness applied.'),
        aiNoteUr:
          aiNoteUr ??
          (telemetry?.autoSummaryUr ||
            'اسمارٹ ایچ ڈی آر اور ملٹی فریم شارپنس خودکار لگائی گئی۔'),
        gradeParams: usedParams,
      };

      setPhotos((prev) => [newPhoto, ...prev].slice(0, 12));
      setReviewPhoto(newPhoto);
    },
    [
      aiProGrade,
      autoIntelligence,
      copy.enhancingAi,
      copy.enhancingPhotonic,
      focusBox.x,
      focusBox.y,
      manualParams,
      mode,
      showToast,
      styleId,
      telemetry,
      zoom,
    ]
  );

  const executeCapture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || cameraState !== 'active' || captureStage) return;

    const startTime = performance.now();
    setShutterFlash(true);
    window.setTimeout(() => setShutterFlash(false), 120);
    setCaptureStage(livePhotoEnabled ? copy.capturingLive : copy.capturingBurst);

    try {
      const preLiveFrames = livePhotoEnabled
        ? (liveRingRef.current?.getSnapshot() ?? [])
        : [];

      const burstCount =
        mode === 'night' || telemetry?.scene === 'low-light' || zoom >= 3.5
          ? 7
          : 4;

      const captured = await captureBurstAndMerge({
        video,
        track: trackRef.current,
        digitalZoom,
        burstCount,
        mirrorX: facingMode === 'user',
      });

      const postLiveFrames = livePhotoEnabled
        ? await capturePostShutterLiveFrames(
            video,
            digitalZoom,
            facingMode === 'user',
            liveFilterCss,
            8,
            60
          )
        : [];

      await runPostCaptureEnhancement(
        captured.rawCanvas,
        captured.mergedCanvas,
        captured.burstFramesUsed,
        captured.width,
        captured.height,
        startTime,
        preLiveFrames,
        postLiveFrames
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Capture failed — please try again'
      );
    } finally {
      setCaptureStage(null);
    }
  }, [
    cameraState,
    captureStage,
    copy.capturingBurst,
    copy.capturingLive,
    digitalZoom,
    facingMode,
    liveFilterCss,
    livePhotoEnabled,
    mode,
    runPostCaptureEnhancement,
    showToast,
    telemetry?.scene,
    zoom,
  ]);

  function handleShutterClick() {
    if (captureStage || countdown !== null) return;
    if (cameraState !== 'active') {
      fileInputRef.current?.click();
      return;
    }
    if (timerSec === 0) {
      void executeCapture();
      return;
    }
    let remaining = timerSec;
    setCountdown(remaining);
    const tId = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        window.clearInterval(tId);
        setCountdown(null);
        void executeCapture();
      } else {
        setCountdown(remaining);
      }
    }, 1000);
  }

  async function handleUploadGalleryPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const startTime = performance.now();
    setCaptureStage(copy.enhancingPhotonic);

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read selected file'));
        reader.readAsDataURL(file);
      });

      const prepared = await prepareCanvasFromDataUrl(dataUrl, 1);
      await runPostCaptureEnhancement(
        prepared.rawCanvas,
        prepared.mergedCanvas,
        1,
        prepared.width,
        prepared.height,
        startTime
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not enhance image');
    } finally {
      setCaptureStage(null);
    }
  }

  const sceneInfo = telemetry ? SCENE_LABELS[telemetry.scene] : SCENE_LABELS.balanced;
  const isLevel = horizonDeg !== null && Math.abs(horizonDeg) <= 1.6;

  return (
    <div className="min-h-screen flex flex-col bg-[#050608] text-[#F5F7FA]">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleUploadGalleryPhoto(e)}
      />

      {/* Strictly 3-Zone Compact Header */}
      <header className="sticky top-0 z-30 h-14 bg-[#080A0E]/90 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            {copy.appTitle}
          </span>

          <nav
            aria-label="Camera workspace navigation"
            className="flex items-center gap-4 sm:gap-6 text-xs sm:text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setAutoIntelligence((a) => !a)}
              className={`hidden sm:inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                autoIntelligence ? 'text-[#F59E0B]' : 'text-[#94A0B2] hover:text-white'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>{autoIntelligence ? 'Auto AI' : 'Manual'}</span>
            </button>

            <button
              type="button"
              onClick={() => setLivePhotoEnabled((v) => !v)}
              className={`min-h-[36px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                livePhotoEnabled ? 'text-[#F59E0B]' : 'text-[#94A0B2] hover:text-white'
              }`}
            >
              <Disc className="w-3.5 h-3.5" />
              <span>{livePhotoEnabled ? copy.liveOnLabel : copy.liveOffLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => setApkModalOpen(true)}
              className="min-h-[36px] text-[#CBD5E1] hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Github className="w-3.5 h-3.5" />
              <span>GitHub APK</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              className="lg:hidden min-h-[36px] text-[#CBD5E1] hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Studio</span>
            </button>

            <button
              type="button"
              onClick={() => setLang((l) => (l === 'en' ? 'ur' : 'en'))}
              className="min-h-[36px] text-[#94A0B2] hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{lang === 'en' ? 'اردو' : 'English'}</span>
            </button>

            {photos[0] && (
              <button
                type="button"
                onClick={() => setReviewPhoto(photos[0])}
                className="hidden md:inline-flex min-h-[36px] items-center text-[#94A0B2] hover:text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {copy.galleryTitle} ({photos.length})
              </button>
            )}
          </nav>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[36px] px-3 sm:px-4 rounded-lg bg-white text-black hover:bg-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span>{lang === 'ur' ? 'فوٹو بہتر کریں' : 'Enhance Photo'}</span>
          </button>
        </div>
      </header>

      {/* Main Responsive Camera Studio */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-0 sm:px-6 lg:px-8 sm:py-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_390px] gap-6 items-start">
        <section
          aria-label="Live Pro Camera Viewfinder"
          className="relative w-full bg-black sm:rounded-3xl sm:border sm:border-white/[0.09] overflow-hidden flex flex-col justify-between min-h-[calc(100dvh-56px)] sm:min-h-[680px]"
        >
          {/* Top Camera Quick Strip */}
          <div className="relative z-20 px-4 pt-3 pb-2 bg-gradient-to-b from-black/80 via-black/45 to-transparent flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleToggleTorch()}
                aria-label={copy.flashLabel}
                className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                  torchOn
                    ? 'bg-[#F59E0B] text-black'
                    : 'bg-black/45 text-white/85 hover:bg-black/70'
                }`}
              >
                <Flashlight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setLivePhotoEnabled((v) => !v)}
                aria-label="Toggle Live Photo"
                className={`min-w-[44px] min-h-[44px] px-2.5 rounded-full text-[11px] font-mono-num font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  livePhotoEnabled
                    ? 'bg-[#F59E0B] text-black'
                    : 'bg-black/45 text-white/75 hover:bg-black/70'
                }`}
              >
                <Disc className="w-3.5 h-3.5" />
                <span>LIVE</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setTimerSec((t) => (t === 0 ? 3 : t === 3 ? 10 : 0))
                }
                aria-label="Timer"
                className={`min-w-[44px] min-h-[44px] px-2 rounded-full text-xs font-mono-num font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  timerSec > 0
                    ? 'bg-[#F59E0B] text-black'
                    : 'bg-black/45 text-white/85 hover:bg-black/70'
                }`}
              >
                <Timer className="w-4 h-4" />
                {timerSec > 0 && <span>{timerSec}s</span>}
              </button>

              <button
                type="button"
                onClick={() => setShowGrid((g) => !g)}
                aria-label={copy.gridLabel}
                className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                  showGrid
                    ? 'bg-white/20 text-white'
                    : 'bg-black/45 text-white/70 hover:bg-black/70'
                }`}
              >
                <Grid3X3 className="w-4 h-4" />
              </button>
            </div>

            <div className="text-right min-w-0">
              <div className="text-xs font-medium text-[#F59E0B] truncate">
                {lang === 'ur' ? sceneInfo.ur : sceneInfo.en}
              </div>
              <div className="text-[11px] font-mono-num text-white/75 truncate">
                {zoom.toFixed(1)}× · {telemetry ? `${telemetry.colorTempKelvin}K` : 'Auto'} ·{' '}
                {capabilities ? `${capabilities.maxWidth}×${capabilities.maxHeight}` : 'HDR'}
              </div>
            </div>
          </div>

          {/* Center Interactive Viewfinder Canvas */}
          <div
            className="relative flex-1 flex items-center justify-center overflow-hidden touch-none select-none cursor-crosshair"
            onClick={(e) => void handleViewfinderTap(e)}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover transition-transform duration-150 ${
                cameraState === 'active' ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                transform: `${facingMode === 'user' ? 'scaleX(-1) ' : ''}scale(${digitalZoom})`,
                filter: liveFilterCss,
              }}
            />

            {shutterFlash && (
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-white/75 z-30 pointer-events-none"
              />
            )}

            {cameraState === 'active' && showGrid && (
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none z-10"
              >
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/20" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/20" />
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/20" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/20" />
              </div>
            )}

            {cameraState === 'active' && horizonDeg !== null && (
              <div
                aria-hidden="true"
                className="absolute inset-0 flex items-center justify-center pointer-events-none z-10"
              >
                <div
                  className={`w-28 h-[1.5px] transition-colors ${
                    isLevel ? 'bg-[#F59E0B]' : 'bg-white/45'
                  }`}
                  style={{ transform: `rotate(${-horizonDeg}deg)` }}
                />
              </div>
            )}

            {cameraState === 'active' && zoom >= 4.5 && (
              <div className="absolute top-3 right-3 z-20 rounded-lg overflow-hidden border border-white/25 bg-black/80 shadow-lg pointer-events-none">
                <div className="relative w-24 h-18">
                  <canvas
                    ref={pipCanvasRef}
                    width={96}
                    height={72}
                    className="w-full h-full object-cover opacity-80"
                  />
                  <div
                    className="absolute inset-0 m-auto border border-[#F59E0B]"
                    style={{
                      width: `${Math.max(12, Math.round(100 / digitalZoom))}%`,
                      height: `${Math.max(12, Math.round(100 / digitalZoom))}%`,
                    }}
                  />
                </div>
                <div className="px-1.5 py-0.5 text-[9px] font-mono-num text-center text-[#F59E0B] bg-black/80">
                  {copy.zoomStabilizer} · {zoom.toFixed(1)}×
                </div>
              </div>
            )}

            {cameraState === 'active' && focusBox.visible && (
              <div
                className="absolute z-20 flex items-center gap-2 pointer-events-auto"
                style={{
                  left: `${focusBox.x * 100}%`,
                  top: `${focusBox.y * 100}%`,
                  transform: 'translate(-50%, -50%)',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="w-16 h-16 border-2 border-[#F59E0B] rounded-sm shadow-[0_0_12px_rgba(245,158,11,0.4)] pointer-events-none" />
                <div className="bg-black/65 backdrop-blur-sm rounded-full px-1.5 py-2 flex flex-col items-center gap-1 border border-white/15">
                  <span className="text-[9px] font-mono-num text-[#F59E0B]">EV</span>
                  <input
                    type="range"
                    aria-label="Exposure compensation"
                    min={-1.5}
                    max={1.5}
                    step={0.1}
                    value={manualEvOffset}
                    onChange={(e) => setManualEvOffset(parseFloat(e.target.value))}
                    className="w-16 accent-[#F59E0B]"
                  />
                </div>
              </div>
            )}

            {countdown !== null && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/30 pointer-events-none">
                <span className="font-display text-7xl font-bold text-white drop-shadow-lg tabular-nums">
                  {countdown}
                </span>
              </div>
            )}

            {captureStage && (
              <div className="absolute inset-0 z-30 bg-black/70 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-6 text-center">
                <RefreshCw className="w-8 h-8 text-[#F59E0B] animate-spin" />
                <p className="text-sm font-medium text-white">{captureStage}</p>
              </div>
            )}

            {cameraState !== 'active' && (
              <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-[#090B0E]">
                <div className="max-w-sm w-full text-center space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-[#141820] border border-white/10 flex items-center justify-center">
                    <Camera className="w-7 h-7 text-[#F59E0B]" />
                  </div>
                  <div className="space-y-1.5">
                    <h1 className="font-display text-xl font-bold text-white text-balance">
                      {copy.allowCameraTitle}
                    </h1>
                    <p className="text-xs sm:text-sm text-[#94A0B2]">
                      {cameraError || copy.allowCameraDesc}
                    </p>
                  </div>

                  <div className="flex flex-col gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => void startCamera(facingMode)}
                      className="min-h-[46px] px-5 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-black text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <Camera className="w-4 h-4" />
                      <span>
                        {cameraState === 'starting' ? 'Starting...' : copy.startCamera}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[44px] px-5 rounded-xl bg-[#141820] hover:bg-[#1C222D] text-white text-xs font-semibold border border-white/10 inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <ImagePlus className="w-4 h-4" />
                      <span>{copy.uploadFallback}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Thumb-Zone Camera Deck */}
          <div className="relative z-20 px-4 pt-3 pb-5 bg-gradient-to-t from-black via-black/90 to-transparent space-y-3">
            {telemetry && cameraState === 'active' && (
              <p className="text-center text-[11px] text-white/80 truncate px-2">
                {lang === 'ur' ? telemetry.autoSummaryUr : telemetry.autoSummaryEn}
              </p>
            )}

            {mode === 'portrait' && (
              <div className="max-w-xs mx-auto flex items-center gap-3 px-3 py-1.5 rounded-full bg-black/65 border border-white/10 text-xs">
                <span className="font-mono-num text-[#F59E0B] font-semibold whitespace-nowrap">
                  f/{manualParams.portraitFStop.toFixed(1)}
                </span>
                <input
                  type="range"
                  aria-label="Portrait aperture f-stop"
                  min={1.4}
                  max={8.0}
                  step={0.2}
                  value={manualParams.portraitFStop}
                  onChange={(e) => {
                    const f = parseFloat(e.target.value);
                    setManualParams((p) => ({
                      ...p,
                      portraitFStop: f,
                      portraitBlur: f >= 7.0 ? 0 : Math.max(0.15, (8.0 - f) / 6.6),
                    }));
                  }}
                  className="studio-range w-full"
                />
              </div>
            )}

            <ZoomDialControl
              zoom={zoom}
              maxHardwareZoom={maxHwZoom}
              onChangeZoom={setZoom}
            />

            <div className="flex items-center justify-center gap-4 sm:gap-5 overflow-x-auto py-0.5">
              {CAMERA_MODES.map((m) => {
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`min-h-[34px] text-xs font-semibold tracking-wide cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                      active ? 'text-[#F59E0B]' : 'text-white/60 hover:text-white'
                    }`}
                  >
                    {lang === 'ur' ? m.labelUr : m.labelEn}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between max-w-sm mx-auto pt-1">
              <button
                type="button"
                onClick={() => {
                  if (photos[0]) setReviewPhoto(photos[0]);
                  else fileInputRef.current?.click();
                }}
                aria-label={copy.galleryTitle}
                className="relative w-12 h-12 rounded-xl overflow-hidden bg-[#141820] border border-white/20 flex items-center justify-center cursor-pointer hover:border-white/50 transition-colors"
              >
                {photos[0] ? (
                  <>
                    <img
                      src={photos[0].enhancedDataUrl}
                      alt="Latest shot"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    {photos[0].liveFrames && photos[0].liveFrames.length > 2 && (
                      <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[8px] font-bold text-[#F59E0B]">
                        LIVE
                      </span>
                    )}
                  </>
                ) : (
                  <ImagePlus className="w-5 h-5 text-white/70" />
                )}
              </button>

              <button
                type="button"
                onClick={handleShutterClick}
                disabled={Boolean(captureStage)}
                aria-label="Capture photo"
                className="w-[74px] h-[74px] rounded-full p-1 border-[3px] border-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform disabled:opacity-50"
              >
                <span className="w-full h-full rounded-full bg-white hover:bg-slate-100 transition-colors flex items-center justify-center">
                  {aiProGrade && (
                    <Sparkles className="w-5 h-5 text-[#D97706] opacity-80" />
                  )}
                </span>
              </button>

              <button
                type="button"
                onClick={handleFlipCamera}
                aria-label={copy.flipCamera}
                className="w-12 h-12 rounded-full bg-[#171B22] border border-white/15 flex items-center justify-center text-white hover:bg-[#222833] cursor-pointer transition-colors"
              >
                <SwitchCamera className="w-5 h-5" />
              </button>
            </div>
          </div>
        </section>

        {/* Right Desktop Sidebar */}
        <aside className="hidden lg:block sticky top-20">
          <IntelligencePanel
            lang={lang}
            autoIntelligence={autoIntelligence}
            aiProGrade={aiProGrade}
            styleId={styleId}
            telemetry={telemetry}
            manualParams={manualParams}
            capabilities={capabilities}
            zoom={zoom}
            photos={photos}
            onToggleAuto={() => setAutoIntelligence((a) => !a)}
            onToggleAiProGrade={() => setAiProGrade((v) => !v)}
            onSelectStyle={setStyleId}
            onChangeManualParams={(patch) => {
              setAutoIntelligence(false);
              setManualParams((prev) => ({ ...prev, ...patch }));
            }}
            onOpenPhoto={setReviewPhoto}
            onDeletePhoto={(id) =>
              setPhotos((prev) => prev.filter((p) => p.id !== id))
            }
            onOpenApkModal={() => setApkModalOpen(true)}
          />
        </aside>
      </main>

      {/* Mobile Bottom Sheet */}
      {mobileSheetOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-end lg:hidden"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            className="w-full max-h-[82dvh] overflow-y-auto bg-[#0C0F14] rounded-t-3xl border-t border-white/15 p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono-num text-[#94A0B2]">
                {copy.deviceTag}
              </span>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                aria-label="Close studio drawer"
                className="min-w-[40px] min-h-[40px] rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <IntelligencePanel
              lang={lang}
              autoIntelligence={autoIntelligence}
              aiProGrade={aiProGrade}
              styleId={styleId}
              telemetry={telemetry}
              manualParams={manualParams}
              capabilities={capabilities}
              zoom={zoom}
              photos={photos}
              onToggleAuto={() => setAutoIntelligence((a) => !a)}
              onToggleAiProGrade={() => setAiProGrade((v) => !v)}
              onSelectStyle={setStyleId}
              onChangeManualParams={(patch) => {
                setAutoIntelligence(false);
                setManualParams((prev) => ({ ...prev, ...patch }));
              }}
              onOpenPhoto={(item) => {
                setMobileSheetOpen(false);
                setReviewPhoto(item);
              }}
              onDeletePhoto={(id) =>
                setPhotos((prev) => prev.filter((p) => p.id !== id))
              }
              onOpenApkModal={() => {
                setMobileSheetOpen(false);
                setApkModalOpen(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Post-Capture Review, Live Photo Playback & Export */}
      <PhotoReviewModal
        photo={reviewPhoto}
        lang={lang}
        onClose={() => setReviewPhoto(null)}
        onUpdatePhoto={(updated) => {
          setReviewPhoto(updated);
          setPhotos((prev) =>
            prev.map((p) => (p.id === updated.id ? updated : p))
          );
        }}
        onDeletePhoto={(id) =>
          setPhotos((prev) => prev.filter((p) => p.id !== id))
        }
      />

      <GitHubApkModal
        open={apkModalOpen}
        onClose={() => setApkModalOpen(false)}
      />

      {statusNotice && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#11151C] border border-white/15 text-xs text-white shadow-xl max-w-[90vw] text-center">
          {statusNotice}
        </div>
      )}
    </div>
  );
}

export default App;
