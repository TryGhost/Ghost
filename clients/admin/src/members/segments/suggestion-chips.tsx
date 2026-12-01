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
    <Inline aria-label="Suggested filters" data-testid="segment-suggestions" gap="sm" role="group">
      {suggestions.map((suggestion) => (
        <Button
          key={suggestion.name}
          className="shrink-0"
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
