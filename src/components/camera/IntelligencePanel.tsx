import React from 'react';
import {
  Camera,
  Cpu,
  Github,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { PHOTOGRAPHIC_STYLES, SCENE_LABELS, getCopy } from '../../data/cameraCopy';
import type {
  CapturedPhotoItem,
  HardwareCapabilities,
  LiveSceneTelemetry,
  PhotographicStyleId,
  PhotonicGradeParams,
  UiLanguage,
} from '../../types/camera';
import { LiveHistogram } from './LiveHistogram';

interface IntelligencePanelProps {
  lang: UiLanguage;
  autoIntelligence: boolean;
  aiProGrade: boolean;
  styleId: PhotographicStyleId;
  telemetry: LiveSceneTelemetry | null;
  manualParams: PhotonicGradeParams;
  capabilities: HardwareCapabilities | null;
  zoom: number;
  photos: CapturedPhotoItem[];
  onToggleAuto: () => void;
  onToggleAiProGrade: () => void;
  onSelectStyle: (id: PhotographicStyleId) => void;
  onChangeManualParams: (patch: Partial<PhotonicGradeParams>) => void;
  onOpenPhoto: (photo: CapturedPhotoItem) => void;
  onDeletePhoto: (id: string) => void;
  onOpenApkModal: () => void;
}

export function IntelligencePanel({
  lang,
  autoIntelligence,
  aiProGrade,
  styleId,
  telemetry,
  manualParams,
  capabilities,
  zoom,
  photos,
  onToggleAuto,
  onToggleAiProGrade,
  onSelectStyle,
  onChangeManualParams,
  onOpenPhoto,
  onDeletePhoto,
  onOpenApkModal,
}: IntelligencePanelProps) {
  const copy = getCopy(lang);
  const sceneInfo = telemetry ? SCENE_LABELS[telemetry.scene] : SCENE_LABELS.balanced;
  const activeParams = autoIntelligence && telemetry ? telemetry.recommendedParams : manualParams;

  return (
    <div className="bg-[#0C0F14] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-5">
      {/* Intelligent Auto-Adjustment Header */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              {lang === 'ur' ? 'انٹیلیجنٹ فوٹونک انجن' : 'Photonic Intelligence'}
            </h2>
            <p className="text-xs text-[#94A0B2]">
              {telemetry
                ? lang === 'ur'
                  ? telemetry.autoSummaryUr
                  : telemetry.autoSummaryEn
                : lang === 'ur'
                  ? 'لائیو سین اور روشنی کا تجزیہ جاری ہے'
                  : 'Analyzing live light, dynamic range & focus'}
            </p>
          </div>
          <span className="font-mono-num text-xs font-semibold text-[#F59E0B] whitespace-nowrap">
            {lang === 'ur' ? sceneInfo.ur : sceneInfo.en}
          </span>
        </div>

        {/* Auto / AI Toggles */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onToggleAuto}
            className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer border transition-colors ${
              autoIntelligence
                ? 'bg-[#F59E0B] text-black border-[#F59E0B]'
                : 'bg-[#141820] text-white/80 border-white/10 hover:text-white'
            }`}
          >
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{autoIntelligence ? copy.autoAiOn : copy.autoAiOff}</span>
          </button>

          <button
            type="button"
            onClick={onToggleAiProGrade}
            className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer border transition-colors ${
              aiProGrade
                ? 'bg-white text-black border-white'
                : 'bg-[#141820] text-white/80 border-white/10 hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{aiProGrade ? copy.geminiTuneOn : copy.geminiTuneOff}</span>
          </button>
        </div>
      </div>

      {/* Live Histogram & Sensor Telemetry */}
      <div className="pt-4 border-t border-white/[0.06] space-y-3">
        <LiveHistogram telemetry={telemetry} />
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="bg-[#090B0E] border border-white/[0.06] rounded-lg px-2.5 py-2">
            <div className="text-[11px] text-[#94A0B2]">Zoom</div>
            <div className="font-mono-num font-semibold text-white">
              {zoom.toFixed(1)}×{' '}
              <span className="text-[10px] text-[#94A0B2]">
                {capabilities && zoom <= capabilities.maxZoom ? 'OPT' : 'SR'}
              </span>
            </div>
          </div>
          <div className="bg-[#090B0E] border border-white/[0.06] rounded-lg px-2.5 py-2">
            <div className="text-[11px] text-[#94A0B2]">Sharpness</div>
            <div className="font-mono-num font-semibold text-white">
              {telemetry ? `${telemetry.sharpnessScore}%` : '—'}
            </div>
          </div>
          <div className="bg-[#090B0E] border border-white/[0.06] rounded-lg px-2.5 py-2">
            <div className="text-[11px] text-[#94A0B2]">Sensor</div>
            <div className="font-mono-num font-semibold text-white truncate">
              {capabilities ? `${capabilities.maxWidth}p` : 'Ready'}
            </div>
          </div>
        </div>
      </div>

      {/* Photographic Styles */}
      <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-white">
            {lang === 'ur' ? 'آئی فون فوٹوگرافک اسٹائل' : 'Photographic Style'}
          </span>
          <span className="text-[#94A0B2] text-[11px]">
            {lang === 'ur' ? 'فوری کلر سائنس' : 'Color Science'}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {PHOTOGRAPHIC_STYLES.map((st) => {
            const active = styleId === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => onSelectStyle(st.id)}
                className={`min-h-[38px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border transition-colors ${
                  active
                    ? 'bg-white text-black border-white'
                    : 'bg-[#141820] text-[#CBD5E1] border-white/[0.08] hover:border-white/20'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/20"
                  style={{ backgroundColor: st.swatchHex }}
                />
                <span className="truncate">{lang === 'ur' ? st.nameUr : st.nameEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Manual Fine-Tuning (shows live auto values when Auto is ON) */}
      <div className="pt-4 border-t border-white/[0.06] space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-white inline-flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-[#94A0B2]" />
            <span>{autoIntelligence ? 'Auto-Computed Parameters' : 'Manual Controls'}</span>
          </span>
          <span className="font-mono-num text-[11px] text-[#94A0B2]">
            EV {activeParams.exposureEv >= 0 ? '+' : ''}
            {activeParams.exposureEv.toFixed(2)}
          </span>
        </div>

        <div className="space-y-2.5 text-xs">
          <label className="block space-y-1">
            <div className="flex justify-between text-[#94A0B2]">
              <span>{copy.hdrLabel}</span>
              <span className="font-mono-num text-white">
                {Math.round(activeParams.highlightRecovery * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={activeParams.highlightRecovery}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onChangeManualParams({
                  highlightRecovery: v,
                  shadowLift: Math.min(0.9, v * 0.72),
                });
              }}
              className="studio-range w-full"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex justify-between text-[#94A0B2]">
              <span>{copy.sharpnessLabel}</span>
              <span className="font-mono-num text-white">
                {Math.round(activeParams.sharpness * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={1.35}
              step={0.05}
              value={activeParams.sharpness}
              onChange={(e) =>
                onChangeManualParams({ sharpness: parseFloat(e.target.value) })
              }
              className="studio-range w-full"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex justify-between text-[#94A0B2]">
              <span>{copy.warmthLabel}</span>
              <span className="font-mono-num text-white">
                {activeParams.warmth >= 0 ? '+' : ''}
                {Math.round(activeParams.warmth * 100)}
              </span>
            </div>
            <input
              type="range"
              min={-0.3}
              max={0.3}
              step={0.02}
              value={activeParams.warmth}
              onChange={(e) =>
                onChangeManualParams({ warmth: parseFloat(e.target.value) })
              }
              className="studio-range w-full"
            />
          </label>
        </div>
      </div>

      {/* Recent Captures Strip */}
      <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-white">{copy.galleryTitle}</span>
          <span className="font-mono-num text-[11px] text-[#94A0B2]">
            {photos.length}
          </span>
        </div>

        {photos.length === 0 ? (
          <div className="rounded-xl bg-[#090B0E] border border-white/[0.06] p-4 text-center text-xs text-[#94A0B2] flex flex-col items-center gap-2">
            <Camera className="w-5 h-5 text-white/30" />
            <span>{copy.noPhotos}</span>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {photos.slice(0, 6).map((item) => (
              <div
                key={item.id}
                className="group relative aspect-square rounded-lg overflow-hidden bg-black border border-white/10"
              >
                <button
                  type="button"
                  onClick={() => onOpenPhoto(item)}
                  className="w-full h-full cursor-pointer block"
                >
                  <img
                    src={item.enhancedDataUrl}
                    alt={`Captured at ${item.zoomFactor.toFixed(1)}x`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </button>
                <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/70 text-[10px] font-mono-num text-white pointer-events-none">
                  {item.zoomFactor.toFixed(1)}×
                </span>
                <button
                  type="button"
                  onClick={() => onDeletePhoto(item.id)}
                  aria-label="Delete capture"
                  className="absolute top-1 right-1 w-6 h-6 rounded bg-black/70 text-white/75 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Android APK Download via GitHub Token */}
      <div className="pt-4 border-t border-white/[0.06]">
        <button
          type="button"
          onClick={onOpenApkModal}
          className="w-full min-h-[44px] px-4 rounded-xl bg-[#151A24] hover:bg-[#1D2432] border border-white/15 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <Github className="w-4 h-4" />
          <span>Build &amp; Download Android APK</span>
        </button>
      </div>
    </div>
  );
}
