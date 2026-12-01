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
      className="gap-1.5"
      data-testid="segment-suggestions"
      role="group"
      wrap
    >
      {suggestions.map((suggestion) => (
        <Button
          key={suggestion.name}
          className="text-muted-foreground"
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
