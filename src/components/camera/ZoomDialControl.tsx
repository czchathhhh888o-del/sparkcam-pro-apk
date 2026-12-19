import React, { useState } from 'react';
import { ZOOM_PRESETS } from '../../data/cameraCopy';

interface ZoomDialControlProps {
  zoom: number;
  maxHardwareZoom: number;
  onChangeZoom: (nextZoom: number) => void;
}

export function ZoomDialControl({
  zoom,
  maxHardwareZoom,
  onChangeZoom,
}: ZoomDialControlProps) {
  const [expandedDial, setExpandedDial] = useState(false);

  const formatZoom = (z: number) => {
    if (z < 1) return `.${Math.round(z * 10)}`;
    return Number.isInteger(z) ? `${z}` : z.toFixed(1);
  };

  return (
    <div className="w-full flex flex-col items-center gap-2 select-none">
      {expandedDial && (
        <div className="w-full max-w-xs px-3 py-2 rounded-2xl bg-black/70 backdrop-blur-md border border-white/10 flex items-center gap-3">
          <span className="text-[11px] font-mono-num text-white/60 whitespace-nowrap">
            0.6×
          </span>
          <input
            type="range"
            aria-label="Precision zoom slider"
            min={0.6}
            max={50}
            step={0.2}
            value={zoom}
            onChange={(e) => onChangeZoom(parseFloat(e.target.value))}
            className="studio-range w-full accent-[#F59E0B]"
          />
          <span className="text-[11px] font-mono-num text-[#F59E0B] font-semibold whitespace-nowrap">
            {zoom.toFixed(1)}×
          </span>
        </div>
      )}

      <div className="flex items-center justify-center gap-1 sm:gap-1.5 px-2 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/10 overflow-x-auto max-w-full">
        {ZOOM_PRESETS.map((preset) => {
          const isActive =
            Math.abs(zoom - preset) < (preset >= 25 ? 4 : preset >= 10 ? 2 : preset >= 5 ? 0.8 : 0.3);
          const isSuperRes = preset > maxHardwareZoom;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => {
                if (isActive) {
                  setExpandedDial((v) => !v);
                } else {
                  onChangeZoom(preset);
                }
              }}
              title={isSuperRes ? `${preset}× Super-Resolution Zoom` : `${preset}× Optical/Sensor Zoom`}
              className={`min-w-[36px] min-h-[36px] px-1.5 rounded-full text-xs font-mono-num font-semibold flex items-center justify-center transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-[#F59E0B] text-black scale-105'
                  : 'text-white/80 hover:text-white hover:bg-white/10'
              }`}
            >
              {formatZoom(preset)}
              {isActive ? '×' : ''}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setExpandedDial((v) => !v)}
          aria-label="Toggle fine zoom wheel"
          className={`min-w-[36px] min-h-[36px] px-2 rounded-full text-[11px] font-mono-num font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
            expandedDial
              ? 'bg-white/20 text-white'
              : 'text-white/60 hover:text-white'
          }`}
        >
          {expandedDial ? 'Done' : 'Fine'}
        </button>
      </div>
    </div>
  );
}
