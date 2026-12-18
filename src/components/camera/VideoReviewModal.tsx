import React, { useEffect, useState } from 'react';
import { Check, Download, Film, X } from 'lucide-react';
import { getCopy } from '../../data/cameraCopy';
import { saveDataUrlToNativeGallery } from '../../lib/nativeBridge';
import type { RecordedVideoClip } from '../../lib/videoRecorderEngine';
import type { UiLanguage } from '../../types/camera';

interface VideoReviewModalProps {
  clip: RecordedVideoClip | null;
  lang: UiLanguage;
  onClose: () => void;
}

export function VideoReviewModal({ clip, lang, onClose }: VideoReviewModalProps) {
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const copy = getCopy(lang);

  useEffect(() => {
    setSaved(false);
    setSaving(false);
  }, [clip?.url]);

  if (!clip) return null;

  async function handleSaveVideo() {
    if (!clip || saving) return;
    setSaving(true);
    try {
      const filename = `SparkCamPro_Video_${Date.now().toString().slice(-6)}.${clip.ext}`;
      // Attempt native Android MediaStore save first when running as APK
      let savedNatively = false;
      try {
        const reader = new FileReader();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Read error'));
          reader.readAsDataURL(clip.blob);
        });
        savedNatively = saveDataUrlToNativeGallery(dataUrl, filename, clip.mimeType);
      } catch {
        savedNatively = false;
      }

      if (!savedNatively) {
        const link = document.createElement('a');
        link.href = clip.url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }

      setSaved(true);
      window.setTimeout(() => setSaved(false), 2600);
    } finally {
      setSaving(false);
    }
  }

  const mm = Math.floor(clip.durationSec / 60);
  const ss = Math.floor(clip.durationSec % 60);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050608] flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Recorded video review"
    >
      <div className="h-14 px-4 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0 bg-[#090B0E]">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-white/90 hover:bg-white/10 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <X className="w-4 h-4" />
          <span>{copy.backToCamera}</span>
        </button>

        <div className="text-xs text-[#94A0B2] font-mono-num flex items-center gap-2 truncate">
          <Film className="w-3.5 h-3.5 text-[#F59E0B]" />
          <span>
            {clip.width}×{clip.height} · {mm}:{String(ss).padStart(2, '0')} · {clip.sizeMb} MB
          </span>
        </div>

        <span className="text-[11px] font-mono-num text-[#F59E0B] uppercase">
          {clip.ext}
        </span>
      </div>

      <div className="flex-1 flex items-center justify-center bg-black p-3 sm:p-6 overflow-hidden">
        <video
          src={clip.url}
          controls
          autoPlay
          playsInline
          loop
          className="max-w-full max-h-full rounded-xl border border-white/10 bg-black"
        />
      </div>

      <div className="border-t border-white/[0.08] bg-[#0B0E13] px-4 py-4 shrink-0">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-3">
          <span className="text-xs text-[#CBD5E1]">{copy.videoReady}</span>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveVideo()}
            className="min-h-[44px] px-5 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-black text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
          >
            {saved ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
            <span>{saved ? 'Saved!' : saving ? 'Saving...' : copy.saveVideo}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
