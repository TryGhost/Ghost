import { Button } from '@tryghost/shade/components';
import { Inline } from '@tryghost/shade/primitives';
import type { SegmentSuggestion } from './segment-suggestions';

export function SuggestionChips({
  suggestions,
  onPick,
}: {
  suggestions: SegmentSuggestion[];
  onPick: (suggestion: SegmentSuggestion) => void;
}) {
  return (
    <Inline
      aria-label="Suggested filters"
      // Padded so the scrolling row doesn't clip a chip's outline.
      className="-m-1 [scrollbar-width:none] gap-1.5 overflow-x-auto p-1 [&::-webkit-scrollbar]:hidden"
      data-testid="segment-suggestions"
      role="group"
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
  );
}
