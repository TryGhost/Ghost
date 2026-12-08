import { useEffect, useRef, useState } from 'react';
import { formatNumber } from '@/lib/ds-utils';

type Pair = { label: string; text: string; background: string };

function readVars(element: Element, cssVars: string[]) {
  const style = getComputedStyle(element);
  return Object.fromEntries(cssVars.map((v) => [v, style.getPropertyValue(v).trim()]));
}

/** Resolves any CSS colour the browser supports to sRGB through a 1px canvas. */
function toRgb(color: string): [number, number, number] | null {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context || !color) {
    return null;
  }
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

function luminance([r, g, b]: [number, number, number]) {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(foreground: string, background: string) {
  const a = toRgb(foreground);
  const b = toRgb(background);
  if (!a || !b) {
    return null;
  }
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function usePalette(cssVars: string[]) {
  const scopeRef = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState<{
    current: Record<string, string>;
  }>({ current: {} });
  const key = cssVars.join();

  useEffect(() => {
    if (!scopeRef.current) {
      return;
    }
    setValues({
      current: readVars(scopeRef.current, cssVars),
    });
    // cssVars is compared by its joined key.
  }, [key]);

  return { scopeRef, ...values };
}

function ContrastCell({ text, background }: { text: string; background: string }) {
  const ratio = contrast(text, background);
  const passes = ratio !== null && ratio >= 4.5;
  return (
    <td className="px-3 py-2">
      <span
        className="inline-flex items-center rounded-sm px-2 py-1 text-sm font-medium"
        style={{ color: text, background }}
      >
        Aa
      </span>{' '}
      <span className={passes ? 'text-text-primary' : 'text-state-danger'}>
        {ratio === null
          ? '—'
          : `${formatNumber(ratio, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${passes ? '' : ' (below AA)'}`}
      </span>
    </td>
  );
}

export function PaletteContrast({ pairs }: { pairs: Pair[] }) {
  const { scopeRef, current } = usePalette(pairs.flatMap((pair) => [pair.text, pair.background]));

  return (
    <div ref={scopeRef}>
      <table className="text-sm">
        <thead>
          <tr className="text-left text-text-secondary">
            <th className="px-3 py-2 font-medium">Pair</th>
            <th className="px-3 py-2 font-medium">Contrast</th>
          </tr>
        </thead>
        <tbody>
          {pairs.map((pair) => (
            <tr key={pair.label} className="border-t border-border-default">
              <td className="px-3 py-2 text-text-primary">
                {pair.label}
                <div className="text-2xs text-text-tertiary">
                  <code>{pair.text}</code> on <code>{pair.background}</code>
                </div>
              </td>
              <ContrastCell background={current[pair.background]} text={current[pair.text]} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
