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
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SwitchCamera,
  Timer,
  X,
} from 'lucide-react';
import {
  CAMERA_MODES,
  PHOTOGRAPHIC_STYLES,
  SCENE_LABELS,
  getCopy,
} from './data/cameraCopy';
import {
  analyzeSourceFrame,
  clamp,
  createDefaultGradeParams,
} from './lib/autoIntelligence';
import {
  detectPrimaryFace,
  type DetectedFaceBox,
} from './lib/faceTracker';
import {
  computeLocalAiProProfile,
} from './lib/localAiGrader';
import {
  LivePhotoRingBuffer,
  capturePostShutterLiveFrames,
} from './lib/livePhotoEngine';
import {
  getNativeCamera2Info,
  isNativeAndroidApp,
  type NativeCamera2Info,
} from './lib/nativeBridge';
import {
  applyPhotonicPipelineAsync,
  canvasToDataUrl,
  captureBurstAndMerge,
  prepareCanvasFromDataUrl,
} from './lib/photonicEngine';
import {
  ProVideoRecorder,
  type RecordedVideoClip,
} from './lib/videoRecorderEngine';
import { IntelligencePanel } from './components/camera/IntelligencePanel';
import { PhotoReviewModal } from './components/camera/PhotoReviewModal';
import { VideoReviewModal } from './components/camera/VideoReviewModal';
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
  // Keep max 4 saved items and liveFrames only on newest item to avoid mobile localStorage stalls
  let slice = items.slice(0, 4).map((item, idx) =>
    idx === 0 ? item : { ...item, liveFrames: undefined }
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
  const [livePhotoEnabled, setLivePhotoEnabled] = useState<boolean>(false);
  const [timerSec, setTimerSec] = useState<0 | 3 | 10>(0);
  const [countdown, setCountdown] = useState<number | null>(null);

  const [autoIntelligence, setAutoIntelligence] = useState<boolean>(true);
  const [aiProGrade, setAiProGrade] = useState<boolean>(false);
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
  const [bgProcessingCount, setBgProcessingCount] = useState<number>(0);
  const [shutterFlash, setShutterFlash] = useState<boolean>(false);
  const [photos, setPhotos] = useState<CapturedPhotoItem[]>(() => loadSavedGallery());
  const [reviewPhoto, setReviewPhoto] = useState<CapturedPhotoItem | null>(null);
  const [recordedClip, setRecordedClip] = useState<RecordedVideoClip | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);
  const [apkModalOpen, setApkModalOpen] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Face Auto-Focus & Smart Portrait Bokeh Lock
  const [faceAfEnabled, setFaceAfEnabled] = useState<boolean>(true);
  const [detectedFace, setDetectedFace] = useState<DetectedFaceBox | null>(null);

  // Pro Video Mode State
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [recordElapsedSec, setRecordElapsedSec] = useState<number>(0);
  const [videoAudioEnabled, setVideoAudioEnabled] = useState<boolean>(true);
  const [videoEisEnabled, setVideoEisEnabled] = useState<boolean>(true);
  const [nativeCamera2, setNativeCamera2] = useState<NativeCamera2Info | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const focusTimerRef = useRef<number | null>(null);
  const liveRingRef = useRef<LivePhotoRingBuffer | null>(null);
  const videoRecorderRef = useRef<ProVideoRecorder | null>(null);

  const copy = useMemo(() => getCopy(lang), [lang]);

  useEffect(() => {
    if (!liveRingRef.current) {
      liveRingRef.current = new LivePhotoRingBuffer(8);
    }
    if (!videoRecorderRef.current) {
      videoRecorderRef.current = new ProVideoRecorder();
    }
    const cam2 = getNativeCamera2Info();
    if (cam2) setNativeCamera2(cam2);

    return () => {
      videoRecorderRef.current?.cancel();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // ignore
    }
  }, [lang]);

  // Defer localStorage serialization so saving never freezes the UI right after capture
  useEffect(() => {
    const saveTimer = window.setTimeout(() => {
      saveGallerySafely(photos);
    }, 150);
    return () => window.clearTimeout(saveTimer);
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
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 60 },
          },
        },
        {
          audio: false,
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
        },
        {
          audio: false,
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 960 },
            aspectRatio: { ideal: 4 / 3 },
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

  // Electronic Horizon Level (throttled so sensor events do not cause 60Hz re-renders)
  useEffect(() => {
    let lastUpdate = 0;
    const onOrientation = (ev: DeviceOrientationEvent) => {
      const now = performance.now();
      if (now - lastUpdate < 120) return;
      if (typeof ev.gamma === 'number' && typeof ev.beta === 'number') {
        lastUpdate = now;
        const deg = clamp(Math.round(ev.gamma * 2) / 2, -45, 45);
        setHorizonDeg((prev) =>
          prev === null || Math.abs(prev - deg) >= 0.5 ? deg : prev
        );
      }
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => window.removeEventListener('deviceorientation', onOrientation);
  }, []);

  const maxHwZoom = capabilities?.supportsZoom ? capabilities.maxZoom : 1;
  const hwZoom = clamp(zoom, capabilities?.minZoom ?? 1, maxHwZoom);
  const digitalZoom = zoom >= 1 ? Math.max(1, zoom / hwZoom) : 1;

  // Apply real hardware zoom ONLY when zoom changes (prevents Camera2 HAL stutter)
  useEffect(() => {
    const track = trackRef.current;
    if (!track || cameraState !== 'active' || !capabilities?.supportsZoom) return;

    void track
      .applyConstraints({
        advanced: [
          {
            zoom: clamp(zoom, capabilities.minZoom, capabilities.maxZoom),
          } as MediaTrackConstraintSet,
        ],
      })
      .catch(() => {
        // ignore transient constraint rejections
      });
  }, [zoom, capabilities, cameraState]);

  // Apply exposure compensation ONLY when user adjusts EV slider manually
  useEffect(() => {
    const track = trackRef.current;
    if (!track || cameraState !== 'active' || !capabilities?.supportsExposureComp) {
      return;
    }

    void track
      .applyConstraints({
        advanced: [
          {
            exposureCompensation: clamp(
              manualEvOffset,
              capabilities.minExposure,
              capabilities.maxExposure
            ),
          } as MediaTrackConstraintSet,
        ],
      })
      .catch(() => {
        // ignore transient constraint rejections
      });
  }, [manualEvOffset, capabilities, cameraState]);

  // Lightweight Scene Analysis + Telephoto Minimap (900ms, only re-renders on meaningful change)
  useEffect(() => {
    if (cameraState !== 'active') return;
    const interval = window.setInterval(() => {
      if (captureStage) return;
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
        setTelemetry((prev) => {
          if (
            !prev ||
            prev.scene !== nextTelemetry.scene ||
            Math.abs(nextTelemetry.meanLuma - prev.meanLuma) > 6 ||
            Math.abs(nextTelemetry.sharpnessScore - prev.sharpnessScore) > 8
          ) {
            return nextTelemetry;
          }
          return prev;
        });
      }

      if (zoom >= 4.5 && pipCanvasRef.current) {
        const pip = pipCanvasRef.current;
        const pCtx = pip.getContext('2d');
        if (pCtx) {
          pCtx.drawImage(video, 0, 0, pip.width, pip.height);
        }
      }
    }, 900);

    return () => window.clearInterval(interval);
  }, [cameraState, captureStage, mode, styleId, zoom, manualEvOffset]);

  // Zero-lag Live Photo Ring Buffer Recorder (pooled canvas copy at 4fps, JPEG encode only on shutter)
  useEffect(() => {
    if (cameraState !== 'active' || !livePhotoEnabled || mode === 'video') return;
    const liveInterval = window.setInterval(() => {
      if (captureStage) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;
      liveRingRef.current?.pushFrame(video, digitalZoom, facingMode === 'user');
    }, 250);

    return () => window.clearInterval(liveInterval);
  }, [cameraState, livePhotoEnabled, mode, captureStage, digitalZoom, facingMode]);

  // Face Auto-Focus & Portrait Bokeh Tracking (650ms lightweight scan)
  useEffect(() => {
    if (cameraState !== 'active' || isRecording || (!faceAfEnabled && mode !== 'portrait')) {
      setDetectedFace(null);
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      void detectPrimaryFace(video, facingMode === 'user').then((face) => {
        if (!cancelled) {
          setDetectedFace(face);
        }
      });
    }, 650);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [cameraState, faceAfEnabled, mode, facingMode, isRecording]);

  // Pro Video Elapsed Timer
  useEffect(() => {
    if (!isRecording || isPaused) return;
    const tId = window.setInterval(() => {
      setRecordElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(tId);
  }, [isRecording, isPaused]);

  // Cleanly stop active video recording when switching away from video mode
  useEffect(() => {
    if (mode !== 'video' && isRecording) {
      videoRecorderRef.current?.cancel();
      setIsRecording(false);
      setIsPaused(false);
      setRecordElapsedSec(0);
    }
  }, [mode, isRecording]);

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
      postLiveFrames: string[] = [],
      openReviewWhenDone = false
    ) => {
      const photoId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const activeParams: PhotonicGradeParams =
        autoIntelligence && telemetry
          ? { ...telemetry.recommendedParams }
          : { ...manualParams };

      const rawDataUrl = canvasToDataUrl(rawCanvas, 0.94);
      const isNight = mode === 'night' || telemetry?.scene === 'low-light';
      const faceRegion = detectedFace
        ? {
            x: detectedFace.cx,
            y: detectedFace.cy,
            rx: detectedFace.w * 0.52,
            ry: detectedFace.h * 0.58,
          }
        : { x: focusBox.x, y: focusBox.y };

      // Push instant raw shot so user sees capture feedback immediately with ZERO UI freeze
      const instantPlaceholder: CapturedPhotoItem = {
        id: photoId,
        createdAt: Date.now(),
        rawDataUrl,
        enhancedDataUrl: rawDataUrl,
        width,
        height,
        zoomFactor: zoom,
        mode,
        styleId,
        scene: telemetry?.scene ?? 'balanced',
        burstFramesUsed,
        processingMs: 0,
        aiEnhanced: false,
        aiNoteEn: copy.bgProcessing,
        aiNoteUr: copy.bgProcessing,
        gradeParams: activeParams,
      };
      setPhotos((prev) => [instantPlaceholder, ...prev].slice(0, 12));
      setBgProcessingCount((c) => c + 1);

      try {
        let usedParams = activeParams;
        let aiUsed = false;
        let aiNoteEn: string | undefined;
        let aiNoteUr: string | undefined;

        if (aiProGrade) {
          // 1. Always compute an instant, zero-latency On-Device AI Pro grade from the real pixels
          const localAi = computeLocalAiProProfile(
            mergedCanvas,
            activeParams,
            mode,
            styleId,
            zoom
          );
          usedParams = localAi.params;
          aiUsed = true;
          aiNoteEn = localAi.noteEn;
          aiNoteUr = localAi.noteUr;
          let toastLabel = lang === 'ur' ? localAi.sceneLabelUr : localAi.sceneLabelEn;

          // 2. Upgrade with server Gemini Vision when online and a real API endpoint is reachable
          const configuredBase = (
            import.meta.env.VITE_AI_API_BASE_URL as string | undefined
          )?.trim().replace(/\/+$/, '');
          const isLocalApkOrigin =
            isNativeAndroidApp() ||
            window.location.protocol === 'capacitor:' ||
            window.location.protocol === 'file:';
          const canReachServerApi =
            (configuredBase || !isLocalApkOrigin) &&
            (typeof navigator === 'undefined' || navigator.onLine !== false);

          if (canReachServerApi) {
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
              const previewDataUrl = previewCanvas.toDataURL('image/jpeg', 0.78);

              const endpoint = configuredBase
                ? `${configuredBase}/api/camera/ai-enhance`
                : '/api/camera/ai-enhance';
              const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(5000),
                body: JSON.stringify({
                  imageBase64: previewDataUrl,
                  mimeType: 'image/jpeg',
                  mode,
                  zoomFactor: zoom,
                  currentParams: localAi.params,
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
                  sceneLabelEn?: string;
                  sceneLabelUr?: string;
                  noteEn: string;
                  noteUr: string;
                };
                usedParams = {
                  ...localAi.params,
                  exposureEv: clamp(aiProfile.exposureEv, -0.9, 0.9),
                  highlightRecovery: clamp(aiProfile.highlightRecovery, 0.1, 0.65),
                  shadowLift: clamp(aiProfile.shadowLift, 0.05, 0.65),
                  contrast: clamp(aiProfile.contrast, 0, 0.42),
                  clarity: clamp(aiProfile.clarity, 0.12, 0.68),
                  sharpness: clamp(aiProfile.sharpness, 0.3, 0.85),
                  denoise: clamp(aiProfile.denoise, 0.1, 0.72),
                  warmth: clamp(aiProfile.warmth, -0.22, 0.22),
                  tint: clamp(aiProfile.tint, -0.08, 0.08),
                  vibrance:
                    styleId === 'film-noir'
                      ? -1.0
                      : clamp(aiProfile.vibrance, 0, 0.48),
                };
                aiNoteEn = aiProfile.noteEn;
                aiNoteUr = aiProfile.noteUr;
                toastLabel =
                  lang === 'ur'
                    ? aiProfile.sceneLabelUr || aiProfile.noteUr
                    : aiProfile.sceneLabelEn || aiProfile.noteEn;
              }
            } catch {
              // Seamlessly keep the On-Device AI Pro grade — never interrupt user with offline errors
            }
          }

          showToast(`AI Pro · ${toastLabel}`, 2200);
        }

        // Run heavy pixel DSP inside background Web Worker (0ms main-thread block!)
        const finalCanvas = await applyPhotonicPipelineAsync(
          mergedCanvas,
          usedParams,
          faceRegion,
          isNight
        );

        const enhancedDataUrl = canvasToDataUrl(finalCanvas, 0.98);
        const elapsedMs = Math.round(performance.now() - startTime);

        let combinedLiveFrames: string[] | undefined;
        if (preLiveFrames.length > 0 || postLiveFrames.length > 0) {
          const anchorCanvas = document.createElement('canvas');
          const lw = Math.min(480, finalCanvas.width);
          const lh = Math.round((lw / finalCanvas.width) * finalCanvas.height);
          anchorCanvas.width = lw;
          anchorCanvas.height = lh;
          anchorCanvas.getContext('2d')?.drawImage(finalCanvas, 0, 0, lw, lh);
          const anchorThumb = anchorCanvas.toDataURL('image/jpeg', 0.76);
          combinedLiveFrames = [
            ...preLiveFrames,
            anchorThumb,
            anchorThumb,
            ...postLiveFrames,
          ];
        }

        const finalized: CapturedPhotoItem = {
          ...instantPlaceholder,
          enhancedDataUrl,
          liveFrames: combinedLiveFrames,
          liveFps: 8,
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

        setPhotos((prev) =>
          prev.map((p) => (p.id === photoId ? finalized : p))
        );
        if (openReviewWhenDone) {
          setReviewPhoto(finalized);
        }
      } finally {
        setBgProcessingCount((c) => Math.max(0, c - 1));
      }
    },
    [
      aiProGrade,
      autoIntelligence,
      copy.bgProcessing,
      detectedFace,
      focusBox.x,
      focusBox.y,
      lang,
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
    window.setTimeout(() => setShutterFlash(false), 100);
    // Only show brief capture label during burst/live read; DSP runs in background!
    if (livePhotoEnabled || mode === 'night') {
      setCaptureStage(livePhotoEnabled ? copy.capturingLive : copy.capturingBurst);
    }

    try {
      const preLiveFrames = livePhotoEnabled
        ? (liveRingRef.current?.encodeSnapshot() ?? [])
        : [];

      const burstCount =
        mode === 'night'
          ? 3
          : telemetry?.scene === 'low-light' || digitalZoom >= 5
            ? 2
            : 1;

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
            5,
            80
          )
        : [];

      setCaptureStage(null);
      // Dispatch enhancement to Web Worker in background so shutter is instantly ready again!
      void runPostCaptureEnhancement(
        captured.rawCanvas,
        captured.mergedCanvas,
        captured.burstFramesUsed,
        captured.width,
        captured.height,
        startTime,
        preLiveFrames,
        postLiveFrames,
        true
      );
    } catch (err) {
      setCaptureStage(null);
      showToast(
        err instanceof Error ? err.message : 'Capture failed — please try again'
      );
    }
  }, [
    cameraState,
    captureStage,
    copy.capturingBurst,
    copy.capturingLive,
    digitalZoom,
    facingMode,
    livePhotoEnabled,
    mode,
    runPostCaptureEnhancement,
    showToast,
    telemetry?.scene,
  ]);

  const handleToggleVideoRecord = useCallback(async () => {
    if (cameraState !== 'active' || !streamRef.current) return;

    if (isRecording) {
      try {
        const clip = await videoRecorderRef.current?.stop();
        setIsRecording(false);
        setIsPaused(false);
        setRecordElapsedSec(0);
        if (clip) {
          setRecordedClip(clip);
        }
      } catch (err) {
        setIsRecording(false);
        setIsPaused(false);
        setRecordElapsedSec(0);
        showToast(err instanceof Error ? err.message : 'Video save failed');
      }
      return;
    }

    try {
      setRecordElapsedSec(0);
      setIsPaused(false);
      await videoRecorderRef.current?.start({
        videoStream: streamRef.current,
        includeAudio: videoAudioEnabled,
        highBitrate: true,
        videoWidth: videoRef.current?.videoWidth || 1920,
        videoHeight: videoRef.current?.videoHeight || 1080,
      });
      setIsRecording(true);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not start video recording'
      );
    }
  }, [cameraState, isRecording, showToast, videoAudioEnabled]);

  function handleTogglePauseVideo() {
    if (!isRecording || !videoRecorderRef.current) return;
    if (isPaused) {
      videoRecorderRef.current.resume();
      setIsPaused(false);
    } else {
      videoRecorderRef.current.pause();
      setIsPaused(true);
    }
  }

  function handleShutterClick() {
    if (mode === 'video') {
      void handleToggleVideoRecord();
      return;
    }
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
        startTime,
        [],
        [],
        true
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not enhance image');
    } finally {
      setCaptureStage(null);
    }
  }

  const sceneInfo = telemetry ? SCENE_LABELS[telemetry.scene] : SCENE_LABELS.balanced;
  const activeStyleInfo = useMemo(
    () => PHOTOGRAPHIC_STYLES.find((s) => s.id === styleId) ?? PHOTOGRAPHIC_STYLES[0],
    [styleId]
  );
  const isLevel = horizonDeg !== null && Math.abs(horizonDeg) <= 1.6;

  // Lightweight GPU-composited live CSS filter so every filter, Auto AI toggle, and manual slider visibly updates immediately
  const liveFilterCss = useMemo(() => {
    const styleFilters: Record<PhotographicStyleId, string | null> = {
      standard: null,
      'rich-contrast': 'contrast(1.22) saturate(1.16) brightness(0.97)',
      vibrant: 'contrast(1.14) saturate(1.42) brightness(1.04)',
      warm: 'contrast(1.1) saturate(1.22) sepia(0.22) brightness(1.03)',
      cool: 'contrast(1.12) saturate(1.16) hue-rotate(-10deg) brightness(1.02)',
      cinema: 'contrast(1.24) saturate(1.18) sepia(0.14) hue-rotate(-8deg) brightness(0.96)',
      'film-noir': 'grayscale(1) contrast(1.34) brightness(0.98)',
    };

    const parts: string[] = [];
    const baseStyle = styleFilters[styleId];
    if (baseStyle) {
      parts.push(baseStyle);
    } else if (!autoIntelligence) {
      // Reflect manual studio sliders live in preview when Auto AI is switched off
      const b = clamp(1 + manualParams.exposureEv * 0.28, 0.65, 1.45);
      const c = clamp(1 + manualParams.contrast * 0.65, 0.75, 1.5);
      const s = clamp(1 + manualParams.vibrance * 0.9, 0, 1.85);
      if (Math.abs(b - 1) > 0.02 || Math.abs(c - 1) > 0.02 || Math.abs(s - 1) > 0.02) {
        parts.push(`brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${s.toFixed(2)})`);
      }
      if (Math.abs(manualParams.warmth) > 0.04) {
        if (manualParams.warmth > 0) {
          parts.push(`sepia(${clamp(manualParams.warmth * 0.65, 0, 0.35).toFixed(2)})`);
        } else {
          parts.push(`hue-rotate(${clamp(manualParams.warmth * 45, -18, 0).toFixed(0)}deg)`);
        }
      }
    } else {
      // Subtle Auto Intelligence live preview boost tailored to detected scene
      const sceneBoost = telemetry?.scene === 'low-light'
        ? 'brightness(1.08) contrast(1.08) saturate(1.12)'
        : telemetry?.scene === 'landscape-sky'
          ? 'contrast(1.08) saturate(1.24)'
          : telemetry?.scene === 'portrait-skin'
            ? 'contrast(1.06) saturate(1.1) brightness(1.03)'
            : 'contrast(1.06) saturate(1.14)';
      parts.push(sceneBoost);
    }

    if (Math.abs(manualEvOffset) > 0.04 && (styleId !== 'standard' || autoIntelligence)) {
      parts.push(`brightness(${clamp(1 + manualEvOffset * 0.26, 0.68, 1.42).toFixed(2)})`);
    }

    return parts.length > 0 ? parts.join(' ') : undefined;
  }, [styleId, autoIntelligence, telemetry?.scene, manualEvOffset, manualParams]);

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

              {mode !== 'video' ? (
                <button
                  type="button"
                  onClick={() => setFaceAfEnabled((v) => !v)}
                  aria-label="Toggle Face Auto-Focus"
                  className={`min-w-[44px] min-h-[44px] px-2.5 rounded-full text-[10px] font-mono-num font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    faceAfEnabled
                      ? 'bg-[#F59E0B] text-black'
                      : 'bg-black/45 text-white/75 hover:bg-black/70'
                  }`}
                >
                  <ScanFace className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{faceAfEnabled ? copy.faceLockOn : copy.faceLockOff}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setVideoAudioEnabled((v) => !v)}
                    aria-label="Toggle video microphone"
                    className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                      videoAudioEnabled
                        ? 'bg-[#F59E0B] text-black'
                        : 'bg-black/45 text-white/75 hover:bg-black/70'
                    }`}
                  >
                    {videoAudioEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoEisEnabled((v) => !v)}
                    aria-label="Toggle video stabilization"
                    className={`min-w-[44px] min-h-[44px] px-2.5 rounded-full text-[10px] font-mono-num font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      videoEisEnabled
                        ? 'bg-[#F59E0B] text-black'
                        : 'bg-black/45 text-white/75 hover:bg-black/70'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{videoEisEnabled ? copy.eisOn : copy.eisOff}</span>
                  </button>
                </>
              )}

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
              {isRecording ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-rose-600 text-white font-mono-num text-xs font-bold">
                  <span className={`w-2 h-2 rounded-full bg-white ${isPaused ? 'opacity-50' : 'animate-pulse'}`} />
                  <span>
                    {String(Math.floor(recordElapsedSec / 60)).padStart(2, '0')}:
                    {String(recordElapsedSec % 60).padStart(2, '0')}
                  </span>
                </div>
              ) : (
                <>
                  <div className="text-xs font-medium text-[#F59E0B] truncate">
                    {lang === 'ur' ? sceneInfo.ur : sceneInfo.en}
                    {styleId !== 'standard'
                      ? ` · ${lang === 'ur' ? activeStyleInfo.nameUr : activeStyleInfo.nameEn}`
                      : ''}
                    {aiProGrade ? ' · AI PRO' : ''}
                  </div>
                  <div className="text-[11px] font-mono-num text-white/75 truncate">
                    {zoom.toFixed(1)}× · {telemetry ? `${telemetry.colorTempKelvin}K` : 'Auto'} ·{' '}
                    {nativeCamera2
                      ? `CAM2 ${nativeCamera2.maxFps}fps`
                      : capabilities
                        ? `${capabilities.maxWidth}×${capabilities.maxHeight}`
                        : 'HDR'}
                  </div>
                </>
              )}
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
              className={`w-full h-full object-cover ${
                cameraState === 'active' ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                filter: liveFilterCss,
                transform: `${facingMode === 'user' ? 'scaleX(-1) ' : ''}scale(${digitalZoom * (mode === 'video' && videoEisEnabled ? 1.08 : 1)}) translateZ(0)`,
                willChange: 'transform',
              }}
            />

            {cameraState === 'active' && detectedFace && !isRecording && (
              <div
                aria-hidden="true"
                className="absolute z-20 pointer-events-none border-2 border-[#F59E0B]/85 rounded-lg transition-all duration-150"
                style={{
                  left: `${(detectedFace.cx - detectedFace.w / 2) * 100}%`,
                  top: `${(detectedFace.cy - detectedFace.h / 2) * 100}%`,
                  width: `${detectedFace.w * 100}%`,
                  height: `${detectedFace.h * 100}%`,
                }}
              >
                <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono-num text-[#F59E0B] whitespace-nowrap">
                  {detectedFace.isHardware ? 'FACE AF' : 'SUBJECT AF'}
                </span>
              </div>
            )}

            {bgProcessingCount > 0 && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-lg bg-black/75 border border-white/15 text-[11px] font-medium text-[#F59E0B] flex items-center gap-1.5 pointer-events-none">
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span>{copy.bgProcessing}</span>
              </div>
            )}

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
              <div className="absolute inset-0 z-30 bg-black/70 flex flex-col items-center justify-center gap-3 p-6 text-center">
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

            <div className="w-full max-w-md mx-auto flex items-center justify-between gap-2 px-1 py-0.5 overflow-x-auto">
              {CAMERA_MODES.map((m) => {
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`min-h-[34px] text-[11px] sm:text-xs font-semibold tracking-wide cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                      active ? 'text-[#F59E0B]' : 'text-white/65 hover:text-white'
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
                    {bgProcessingCount > 0 ? (
                      <span className="absolute inset-0 bg-black/50 flex items-center justify-center">
                        <RefreshCw className="w-4 h-4 text-[#F59E0B] animate-spin" />
                      </span>
                    ) : photos[0].liveFrames && photos[0].liveFrames.length > 2 ? (
                      <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[8px] font-bold text-[#F59E0B]">
                        LIVE
                      </span>
                    ) : null}
                  </>
                ) : (
                  <ImagePlus className="w-5 h-5 text-white/70" />
                )}
              </button>

              <button
                type="button"
                onClick={handleShutterClick}
                disabled={Boolean(captureStage)}
                aria-label={mode === 'video' ? (isRecording ? 'Stop recording' : 'Start recording') : 'Capture photo'}
                className="w-[74px] h-[74px] rounded-full p-1 border-[3px] border-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform disabled:opacity-50"
              >
                {mode === 'video' ? (
                  <span
                    className={`transition-all flex items-center justify-center bg-rose-500 hover:bg-rose-600 ${
                      isRecording ? 'w-7 h-7 rounded-md' : 'w-full h-full rounded-full'
                    }`}
                  />
                ) : (
                  <span className="w-full h-full rounded-full bg-white hover:bg-slate-100 transition-colors flex items-center justify-center">
                    {aiProGrade && (
                      <Sparkles className="w-5 h-5 text-[#D97706] opacity-80" />
                    )}
                  </span>
                )}
              </button>

              {isRecording ? (
                <button
                  type="button"
                  onClick={handleTogglePauseVideo}
                  aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
                  className="w-12 h-12 rounded-full bg-[#171B22] border border-white/15 flex items-center justify-center text-white hover:bg-[#222833] cursor-pointer transition-colors"
                >
                  {isPaused ? <Play className="w-5 h-5" /> : <Pause className="w-5 h-5" />}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  aria-label={copy.flipCamera}
                  className="w-12 h-12 rounded-full bg-[#171B22] border border-white/15 flex items-center justify-center text-white hover:bg-[#222833] cursor-pointer transition-colors"
                >
                  <SwitchCamera className="w-5 h-5" />
                </button>
              )}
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

      <VideoReviewModal
        clip={recordedClip}
        lang={lang}
        onClose={() => {
          if (recordedClip?.url) URL.revokeObjectURL(recordedClip.url);
          setRecordedClip(null);
        }}
      />

      <GitHubApkModal
        open={apkModalOpen}
        onClose={() => setApkModalOpen(false)}
      />

      {statusNotice && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-full bg-[#11151C]/92 backdrop-blur-md border border-white/15 text-[11px] font-medium text-[#F59E0B] shadow-xl max-w-[90vw] text-center pointer-events-none">
          {statusNotice}
        </div>
      )}
    </div>
  );
}

export default App;
