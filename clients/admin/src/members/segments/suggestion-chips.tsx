import { Button } from '@tryghost/shade/components';
import { Inline } from '@tryghost/shade/primitives';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { SegmentSuggestion } from './segment-suggestions';

// From the row's edge (which sits 4px outside the chevron's): chips are gone under the 28px
// chevron and an 8px gap, then fade in over the next 16px.
const CLEAR = '40px';
const FADE_END = '56px';

/** Whether the row has more chips past its start and end. */
function useOverflow(ref: RefObject<HTMLElement | null>) {
  const [overflow, setOverflow] = useState({ start: false, end: false });

  useEffect(() => {
    const row = ref.current;
    if (!row) {
      return;
    }
    const update = () => {
      const start = row.scrollLeft > 1;
      const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
      setOverflow((current) =>
        current.start === start && current.end === end ? current : { start, end },
      );
    };
    // It reports once on observing, which sets the first state.
    const observer = new ResizeObserver(update);
    observer.observe(row);
    row.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      row.removeEventListener('scroll', update);
    };
  }, [ref]);

  return overflow;
}

function ScrollButton({ side, onClick }: { side: 'start' | 'end'; onClick: () => void }) {
  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-y-0 flex items-center',
        side === 'start' ? 'left-0' : 'right-0',
      )}
    >
      {/* Out of the tab order: tabbing through the chips scrolls them anyway. */}
      <Button
        aria-label={side === 'start' ? 'Show earlier suggestions' : 'Show more suggestions'}
        className="pointer-events-auto rounded-full bg-surface-elevated-2 text-foreground"
        size="icon-sm"
        tabIndex={-1}
        type="button"
        variant="outline"
        onClick={onClick}
      >
        {side === 'start' ? <LucideIcon.ChevronLeft /> : <LucideIcon.ChevronRight />}
      </Button>
    </div>
  );
}

export function SuggestionChips({
  suggestions,
  onPick,
}: {
  suggestions: SegmentSuggestion[];
  onPick: (suggestion: SegmentSuggestion) => void;
}) {
  const rowRef = useRef<HTMLElement>(null);
  const overflow = useOverflow(rowRef);

  const scroll = (direction: -1 | 1) => {
    const row = rowRef.current;
    if (row) {
      row.scrollBy({ left: direction * row.clientWidth * 0.7, behavior: 'smooth' });
    }
  };

  // The chips fade out under a chevron wherever the row runs on.
  const mask = `linear-gradient(to right, ${
    overflow.start ? `transparent ${CLEAR}, black ${FADE_END}` : 'black'
  }, ${
    overflow.end ? `black calc(100% - ${FADE_END}), transparent calc(100% - ${CLEAR})` : 'black'
  })`;

  return (
    <div className="relative">
      <Inline
        ref={rowRef}
        aria-label="Suggested filters"
        // Padded so the scrolling row doesn't clip a chip's outline.
        className="-m-1 [scrollbar-width:none] gap-1.5 overflow-x-auto p-1 [&::-webkit-scrollbar]:hidden"
        data-testid="segment-suggestions"
        role="group"
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      >
        {suggestions.map((suggestion) => (
          <Button
            key={suggestion.name}
            className="shrink-0 text-muted-foreground"
            size="sm"
            type="button"
            variant="outline"
            onClick={() => onPick(suggestion)}
          >
            {suggestion.name}
          </Button>
        ))}
      </Inline>
      {overflow.start && <ScrollButton side="start" onClick={() => scroll(-1)} />}
      {overflow.end && <ScrollButton side="end" onClick={() => scroll(1)} />}
    </div>
  );
}
