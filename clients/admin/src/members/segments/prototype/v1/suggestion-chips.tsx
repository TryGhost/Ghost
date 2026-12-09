import { Button } from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SegmentSuggestion } from '@/members/segments/segment-suggestions';

/** The suggestions, on one line that scrolls sideways, fading at an edge with more behind it. */
export function SuggestionChips({
  suggestions,
  onPick,
}: {
  suggestions: SegmentSuggestion[];
  onPick: (suggestion: SegmentSuggestion) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) {
      return;
    }
    const start = row.scrollLeft > 1;
    const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    setEdges((current) =>
      current.start === start && current.end === end ? current : { start, end },
    );
  }, []);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    // A vertical mouse wheel scrolls the row along. React's wheel events can't be cancelled.
    const scrollAlong = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
        return;
      }
      const atStart = row.scrollLeft <= 0;
      const atEnd = row.scrollLeft + row.clientWidth >= row.scrollWidth - 1;
      if ((event.deltaY < 0 && atStart) || (event.deltaY > 0 && atEnd)) {
        return;
      }
      event.preventDefault();
      row.scrollLeft += event.deltaY;
    };
    row.addEventListener('wheel', scrollAlong, { passive: false });
    return () => {
      observer.disconnect();
      row.removeEventListener('wheel', scrollAlong);
    };
  }, [measure]);

  const fade = 'transparent, black 32px';
  const mask =
    edges.start && edges.end
      ? `linear-gradient(to right, ${fade}, black calc(100% - 32px), transparent)`
      : edges.start
        ? `linear-gradient(to right, ${fade})`
        : edges.end
          ? 'linear-gradient(to right, black calc(100% - 32px), transparent)'
          : undefined;

  return (
    <div
      ref={rowRef}
      aria-label="Suggestions"
      // Padded so the scrolling row doesn't clip a focused chip's ring.
      className="-m-1 flex [scrollbar-width:none] gap-2 overflow-x-auto p-1 [&::-webkit-scrollbar]:hidden"
      data-testid="segment-suggestions"
      role="group"
      style={{ maskImage: mask, WebkitMaskImage: mask }}
      onScroll={measure}
    >
      {suggestions.map((suggestion) => (
        <Button
          key={suggestion.name}
          className="shrink-0"
          size="sm"
          type="button"
          variant="outline"
          onClick={() => onPick(suggestion)}
        >
          <LucideIcon.Plus />
          {suggestion.name}
        </Button>
      ))}
    </div>
  );
}
