import { useMemo } from 'react';
import { encode } from 'uqr';

/** A QR code drawn as one SVG path, in currentColor. */
export function QrCode({
  value,
  label,
  className,
}: {
  value: string;
  label: string;
  className?: string;
}) {
  const { path, size } = useMemo(() => {
    const { data, size: modules } = encode(value, { border: 0 });
    let d = '';
    data.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) {
          d += `M${x} ${y}h1v1h-1z`;
        }
      });
    });
    return { path: d, size: modules };
  }, [value]);

  return (
    <svg
      aria-label={label}
      className={className}
      data-value={value}
      role="img"
      shapeRendering="crispEdges"
      viewBox={`0 0 ${size} ${size}`}
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}
