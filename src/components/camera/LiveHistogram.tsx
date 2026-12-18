import React from 'react';
import type { LiveSceneTelemetry } from '../../types/camera';

interface LiveHistogramProps {
  telemetry: LiveSceneTelemetry | null;
}

export function LiveHistogram({ telemetry }: LiveHistogramProps) {
  const bins = telemetry?.histogram ?? new Array<number>(24).fill(0.12);
  const width = 192;
  const height = 44;
  const barW = width / bins.length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-[#94A0B2] font-mono-num">
        <span>Luminance Histogram</span>
        <span>
          {telemetry ? `${telemetry.colorTempKelvin}K · DR ${telemetry.dynamicRangeScore}%` : 'Metering'}
        </span>
      </div>
      <div className="w-full h-12 rounded-lg bg-[#090B0E] border border-white/[0.07] p-1.5 flex items-end">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-full overflow-visible"
          aria-label="Live camera luminance histogram"
        >
          {bins.map((val, idx) => {
            const barH = Math.max(2, val * (height - 2));
            const x = idx * barW + 0.8;
            const y = height - barH;
            const isShadow = idx < 4;
            const isHighlight = idx > 19;
            return (
              <rect
                key={idx}
                x={x}
                y={y}
                width={Math.max(1.5, barW - 1.6)}
                height={barH}
                rx={1}
                fill={
                  isHighlight
                    ? '#F59E0B'
                    : isShadow
                      ? '#64748B'
                      : '#E2E8F0'
                }
                opacity={0.85}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
