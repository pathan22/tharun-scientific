import { useMemo } from 'react';
import { encodeCode128B } from '../../utils/code128';

interface Code128BarcodeProps {
  value?: string;
  height?: number;
  showText?: boolean;
  className?: string;
}

export function Code128Barcode({
  value = '',
  height = 44,
  showText = true,
  className = '',
}: Code128BarcodeProps) {
  const encoded = useMemo(() => encodeCode128B(value), [value]);

  if (!value.trim()) {
    return (
      <div className={`text-[11px] font-mono text-slate-400 italic ${className}`}>
        No barcode assigned
      </div>
    );
  }

  if (!encoded.valid || encoded.totalModules <= 0) {
    return (
      <div className={`text-[11px] font-mono text-rose-600 ${className}`}>
        Unsupported Code 128 characters
      </div>
    );
  }

  const quietZone = 8;
  const viewWidth = encoded.totalModules + quietZone * 2;

  return (
    <div className={`inline-flex flex-col items-center bg-white px-2 py-1.5 rounded border border-slate-200 ${className}`}>
      <svg
        viewBox={`0 0 ${viewWidth} ${height}`}
        className="w-full max-w-[200px] h-auto"
        style={{ height: `${height}px` }}
        role="img"
        aria-label={`Code 128 barcode ${encoded.normalized}`}
        preserveAspectRatio="none"
      >
        <rect x={0} y={0} width={viewWidth} height={height} fill="#ffffff" />
        {encoded.bars.map((bar, idx) => (
          <rect
            key={idx}
            x={quietZone + bar.x}
            y={0}
            width={bar.width}
            height={height}
            fill="#000000"
          />
        ))}
      </svg>
      {showText && (
        <span className="mt-1 text-[11px] font-mono font-bold tracking-wider text-slate-900 select-all">
          {encoded.normalized}
        </span>
      )}
    </div>
  );
}
