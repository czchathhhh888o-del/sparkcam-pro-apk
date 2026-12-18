import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Film,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { PHOTOGRAPHIC_STYLES, SCENE_LABELS, getCopy } from '../../data/cameraCopy';
import { exportLivePhotoVideoBlob } from '../../lib/livePhotoEngine';
import { saveDataUrlToNativeGallery } from '../../lib/nativeBridge';
import {
  exportDataUrlAsFormat,
  reprocessDataUrlWithParams,
} from '../../lib/photonicEngine';
import type {
  CapturedPhotoItem,
  PhotographicStyleId,
  PhotonicGradeParams,
  UiLanguage,
} from '../../types/camera';

interface PhotoReviewModalProps {
  photo: CapturedPhotoItem | null;
  lang: UiLanguage;
  onClose: () => void;
  onUpdatePhoto: (updated: CapturedPhotoItem) => void;
  onDeletePhoto: (id: string) => void;
}

export function PhotoReviewModal({
  photo,
  lang,
  onClose,
  onUpdatePhoto,
  onDeletePhoto,
}: PhotoReviewModalProps) {
  const [splitPct, setSplitPct] = useState(24);
  const [inspectZoom, setInspectZoom] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [draftParams, setDraftParams] = useState<PhotonicGradeParams | null>(null);
  const [reprocessing, setReprocessing] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const [isPlayingLive, setIsPlayingLive] = useState(false);
  const [liveFrameIdx, setLiveFrameIdx] = useState(0);
  const [exportingClip, setExportingClip] = useState(false);
  const liveTimerRef = useRef<number | null>(null);

  const copy = getCopy(lang);

  useEffect(() => {
    if (photo) {
      setDraftParams({ ...photo.gradeParams });
      setSplitPct(24);
      setInspectZoom(false);
      setSavedNotice(false);
      setIsPlayingLive(false);
      setLiveFrameIdx(0);
    }
    return () => {
      if (liveTimerRef.current) window.clearInterval(liveTimerRef.current);
    };
  }, [photo?.id]);

  // Animate Live Photo sequence when playing
  useEffect(() => {
    if (!isPlayingLive || !photo?.liveFrames || photo.liveFrames.length === 0) {
      if (liveTimerRef.current) window.clearInterval(liveTimerRef.current);
      return;
    }

    const total = photo.liveFrames.length;
    const fps = photo.liveFps || 12;
    let idx = 0;
    setLiveFrameIdx(0);

    liveTimerRef.current = window.setInterval(() => {
      idx += 1;
      if (idx >= total) {
        if (liveTimerRef.current) window.clearInterval(liveTimerRef.current);
        setIsPlayingLive(false);
        setLiveFrameIdx(0);
      } else {
        setLiveFrameIdx(idx);
      }
    }, Math.round(1000 / fps));

    return () => {
      if (liveTimerRef.current) window.clearInterval(liveTimerRef.current);
    };
  }, [isPlayingLive, photo?.id, photo?.liveFrames, photo?.liveFps]);

  if (!photo || !draftParams) return null;

  const sceneInfo = SCENE_LABELS[photo.scene] ?? SCENE_LABELS.balanced;
  const hasLiveFrames = Boolean(photo.liveFrames && photo.liveFrames.length > 2);

  async function handleReprocess(nextParams: PhotonicGradeParams, nextStyleId?: PhotographicStyleId) {
    if (!photo) return;
    setReprocessing(true);
    try {
      const start = performance.now();
      const updatedUrl = await reprocessDataUrlWithParams(photo.rawDataUrl, nextParams);
      const elapsed = Math.round(performance.now() - start);
      onUpdatePhoto({
        ...photo,
        enhancedDataUrl: updatedUrl,
        gradeParams: nextParams,
        styleId: nextStyleId ?? photo.styleId,
        processingMs: elapsed,
      });
    } finally {
      setReprocessing(false);
    }
  }

  function handleStyleSwitch(styleId: PhotographicStyleId) {
    const preset = PHOTOGRAPHIC_STYLES.find((s) => s.id === styleId);
    if (!preset || !draftParams) return;
    const next: PhotonicGradeParams = {
      ...draftParams,
      exposureEv: Math.max(-1.5, Math.min(1.5, preset.toneBias)),
      warmth: preset.warmthBias,
      vibrance: styleId === 'film-noir' ? -1.0 : 0.14 + preset.vibranceBias,
      contrast: 0.1 + preset.contrastBias,
    };
    setDraftParams(next);
    void handleReprocess(next, styleId);
  }

  function triggerSaveFile(dataUrl: string, filename: string, mimeType: string) {
    const savedNative = saveDataUrlToNativeGallery(dataUrl, filename, mimeType);
    if (!savedNative) {
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2600);
  }

  function handleDownloadStill() {
    if (!photo) return;
    try {
      triggerSaveFile(
        photo.enhancedDataUrl,
        `SparkCamPro_${photo.zoomFactor.toFixed(1)}x_${photo.id.slice(0, 6)}.jpg`,
        'image/jpeg'
      );
    } catch {
      // ignore
    }
  }

  async function handleDownloadPng() {
    if (!photo) return;
    try {
      const pngUrl = await exportDataUrlAsFormat(photo.enhancedDataUrl, 'png');
      triggerSaveFile(
        pngUrl,
        `SparkCamPro_Lossless_${photo.id.slice(0, 6)}.png`,
        'image/png'
      );
    } catch {
      // ignore
    }
  }

  function handleDownloadRaw() {
    if (!photo) return;
    try {
      triggerSaveFile(
        photo.rawDataUrl,
        `SparkCamPro_RAW_${photo.id.slice(0, 6)}.jpg`,
        'image/jpeg'
      );
    } catch {
      // ignore
    }
  }

  async function handleDownloadLiveClip() {
    if (!photo?.liveFrames || photo.liveFrames.length === 0 || exportingClip) return;
    setExportingClip(true);
    try {
      const { blob, ext } = await exportLivePhotoVideoBlob(
        photo.liveFrames,
        photo.liveFps || 12
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `SparkCamPro_Live_${photo.id.slice(0, 6)}.${ext}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } finally {
      setExportingClip(false);
    }
  }

  const activeLiveSrc =
    isPlayingLive && photo.liveFrames?.[liveFrameIdx]
      ? photo.liveFrames[liveFrameIdx]
      : photo.enhancedDataUrl;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050608] flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Captured photo quality review"
    >
      {/* Top Bar */}
      <div className="h-14 px-4 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0 bg-[#090B0E]/90 backdrop-blur-md">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-white/90 hover:bg-white/10 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <X className="w-4 h-4" />
          <span>{copy.backToCamera}</span>
        </button>

        <div className="text-xs text-[#94A0B2] font-mono-num truncate text-center">
          <span>{photo.width}×{photo.height}</span>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{photo.zoomFactor.toFixed(1)}×</span>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{photo.burstFramesUsed}F HDR</span>
          {hasLiveFrames && (
            <>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="text-[#F59E0B]">LIVE</span>
            </>
          )}
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{lang === 'ur' ? sceneInfo.ur : sceneInfo.en}</span>
        </div>

        <button
          type="button"
          onClick={() => {
            onDeletePhoto(photo.id);
            onClose();
          }}
          aria-label="Delete photo"
          className="min-h-[40px] min-w-[40px] rounded-lg text-white/60 hover:text-rose-400 hover:bg-white/5 flex items-center justify-center cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Main Comparison Stage */}
      <div className="flex-1 relative overflow-hidden flex items-center justify-center bg-black p-2 sm:p-6">
        <div
          className="relative max-w-full max-h-full flex items-center justify-center overflow-hidden rounded-xl border border-white/10"
          style={{
            aspectRatio: `${photo.width} / ${photo.height}`,
            maxHeight: '100%',
            maxWidth: '100%',
          }}
          onPointerDown={() => {
            if (hasLiveFrames && !isPlayingLive) {
              setIsPlayingLive(true);
            }
          }}
        >
          {/* Enhanced Image or Live Motion Frame */}
          <img
            src={activeLiveSrc}
            alt="Photonic enhanced output"
            referrerPolicy="no-referrer"
            className={`w-full h-full object-contain transition-transform duration-200 ${
              isPlayingLive
                ? 'scale-[1.03]'
                : inspectZoom
                  ? 'scale-[2.2] cursor-zoom-out'
                  : 'scale-100 cursor-zoom-in'
            }`}
            onClick={() => {
              if (!isPlayingLive) setInspectZoom((z) => !z);
            }}
          />

          {/* Raw Image (Clipped Left Portion for Before/After Split when not playing Live) */}
          {!isPlayingLive && (
            <>
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              >
                <img
                  src={photo.rawDataUrl}
                  alt="Raw sensor capture"
                  referrerPolicy="no-referrer"
                  className={`w-full h-full object-contain transition-transform duration-200 ${
                    inspectZoom ? 'scale-[2.2]' : 'scale-100'
                  }`}
                />
              </div>

              <div
                aria-hidden="true"
                className="absolute inset-y-0 w-0.5 bg-white/90 shadow-[0_0_10px_rgba(0,0,0,0.8)] pointer-events-none"
                style={{ left: `${splitPct}%` }}
              />

              <div className="absolute top-3 left-3 px-2 py-1 rounded bg-black/65 text-[11px] font-medium text-white/85 pointer-events-none">
                {copy.beforeLabel}
              </div>
              <div className="absolute top-3 right-3 px-2 py-1 rounded bg-black/65 text-[11px] font-medium text-[#F59E0B] pointer-events-none">
                {copy.afterLabel}
              </div>

              <input
                type="range"
                aria-label="Before and after comparison slider"
                min={0}
                max={100}
                value={splitPct}
                onChange={(e) => setSplitPct(Number(e.target.value))}
                className="absolute inset-x-0 bottom-4 mx-auto w-[72%] max-w-sm studio-range z-20 cursor-ew-resize"
              />
            </>
          )}

          {isPlayingLive && (
            <div className="absolute top-3 left-3 px-2.5 py-1 rounded bg-[#F59E0B] text-black text-[11px] font-bold tracking-wide pointer-events-none">
              LIVE
            </div>
          )}
        </div>

        {/* Floating Live Play & Zoom Inspect Controls */}
        <div className="absolute top-4 right-4 flex items-center gap-2">
          {hasLiveFrames && (
            <button
              type="button"
              onClick={() => setIsPlayingLive((p) => !p)}
              className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border cursor-pointer backdrop-blur-md ${
                isPlayingLive
                  ? 'bg-[#F59E0B] text-black border-[#F59E0B]'
                  : 'bg-black/65 text-white border-white/15 hover:bg-black/80'
              }`}
            >
              {isPlayingLive ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlayingLive ? 'Stop' : copy.holdForLive}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setInspectZoom((z) => !z)}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer backdrop-blur-md ${
              inspectZoom
                ? 'bg-[#F59E0B] text-black border-[#F59E0B]'
                : 'bg-black/65 text-white border-white/15 hover:bg-black/80'
            }`}
          >
            <ZoomIn className="w-3.5 h-3.5" />
            <span>{inspectZoom ? '1× Fit' : '2.2× Inspect'}</span>
          </button>
        </div>
      </div>

      {/* AI Note & Tuning Controls */}
      <div className="border-t border-white/[0.08] bg-[#0B0E13] px-4 py-3 space-y-3 shrink-0">
        {(photo.aiNoteEn || photo.aiNoteUr) && (
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-3 text-xs text-[#C7D0DC]">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
              <span className="truncate">
                {lang === 'ur' ? photo.aiNoteUr || photo.aiNoteEn : photo.aiNoteEn}
              </span>
            </div>
            <span className="font-mono-num text-[11px] text-[#94A0B2] whitespace-nowrap shrink-0">
              {photo.processingMs}ms
            </span>
          </div>
        )}

        {showEditor && (
          <div className="max-w-3xl mx-auto space-y-3 pt-1 pb-2 border-t border-white/[0.06]">
            {/* Style Selector */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {PHOTOGRAPHIC_STYLES.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => handleStyleSwitch(st.id)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 border ${
                    photo.styleId === st.id
                      ? 'bg-white text-black border-white'
                      : 'bg-[#141820] text-[#C7D0DC] border-white/10 hover:text-white'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: st.swatchHex }}
                  />
                  <span>{lang === 'ur' ? st.nameUr : st.nameEn}</span>
                </button>
              ))}
            </div>

            {/* Fine Tune Sliders */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <label className="space-y-1">
                <div className="flex justify-between text-[#94A0B2]">
                  <span>{copy.exposureLabel}</span>
                  <span className="font-mono-num text-white">
                    {draftParams.exposureEv >= 0 ? '+' : ''}
                    {draftParams.exposureEv.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={-1.2}
                  max={1.2}
                  step={0.05}
                  value={draftParams.exposureEv}
                  onChange={(e) =>
                    setDraftParams({ ...draftParams, exposureEv: parseFloat(e.target.value) })
                  }
                  className="studio-range w-full"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-[#94A0B2]">
                  <span>{copy.hdrLabel}</span>
                  <span className="font-mono-num text-white">
                    {Math.round(draftParams.highlightRecovery * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={draftParams.highlightRecovery}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    setDraftParams({
                      ...draftParams,
                      highlightRecovery: v,
                      shadowLift: Math.min(0.9, v * 0.72),
                    });
                  }}
                  className="studio-range w-full"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-[#94A0B2]">
                  <span>{copy.sharpnessLabel}</span>
                  <span className="font-mono-num text-white">
                    {Math.round(draftParams.sharpness * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  value={draftParams.sharpness}
                  onChange={(e) =>
                    setDraftParams({ ...draftParams, sharpness: parseFloat(e.target.value) })
                  }
                  className="studio-range w-full"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-[#94A0B2]">
                  <span>{copy.apertureLabel}</span>
                  <span className="font-mono-num text-white">
                    f/{draftParams.portraitFStop.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1.4}
                  max={8.0}
                  step={0.2}
                  value={draftParams.portraitFStop}
                  onChange={(e) => {
                    const f = parseFloat(e.target.value);
                    setDraftParams({
                      ...draftParams,
                      portraitFStop: f,
                      portraitBlur: f >= 7.0 ? 0 : Math.max(0.15, (8.0 - f) / 6.6),
                    });
                  }}
                  className="studio-range w-full"
                />
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={reprocessing}
                onClick={() => void handleReprocess(draftParams)}
                className="min-h-[38px] px-4 rounded-lg bg-[#1A202C] hover:bg-[#242C3C] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer border border-white/10"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reprocessing ? 'animate-spin' : ''}`} />
                <span>{copy.reprocess}</span>
              </button>
            </div>
          </div>
        )}

        {/* Primary Bottom Action Row */}
        <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => setShowEditor((s) => !s)}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer border ${
              showEditor
                ? 'bg-white/15 text-white border-white/25'
                : 'bg-[#141820] text-[#E2E8F0] border-white/10 hover:bg-[#1C222D]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Photonic Studio</span>
          </button>

          <div className="flex flex-1 sm:flex-none flex-wrap items-center justify-end gap-2">
            {hasLiveFrames && (
              <button
                type="button"
                disabled={exportingClip}
                onClick={() => void handleDownloadLiveClip()}
                className="min-h-[42px] px-3 rounded-xl bg-[#171E2B] hover:bg-[#20293A] text-white text-xs font-semibold border border-white/15 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Film className="w-4 h-4 text-[#F59E0B]" />
                <span>{exportingClip ? 'Encoding...' : copy.saveLiveVideo}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleDownloadRaw}
              className="min-h-[42px] px-3 rounded-xl bg-[#141820] hover:bg-[#1C222D] text-[#CBD5E1] text-xs font-medium border border-white/10 inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <span>{copy.saveRawOriginal}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadPng()}
              className="min-h-[42px] px-3 rounded-xl bg-[#141820] hover:bg-[#1C222D] text-[#CBD5E1] text-xs font-medium border border-white/10 inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <span>{copy.savePngLossless}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadStill}
              className="flex-1 sm:flex-none min-h-[42px] px-4 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-black text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {savedNotice ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
              <span>{savedNotice ? 'Saved!' : copy.savePhoto}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
