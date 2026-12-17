import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import {
  CONTENT_TYPES,
  type ContentType,
  contentOptions,
  getContentMenuTitle,
} from '@/analytics/utils/content-helpers';

type ContentTypeMenuProps = {
  value: ContentType;
  includeSources: boolean;
  onValueChange: (value: ContentType) => void;
};

export function ContentTypeMenu({ value, includeSources, onValueChange }: ContentTypeMenuProps) {
  const options = includeSources
    ? contentOptions
    : contentOptions.filter((option) => option.value !== CONTENT_TYPES.SOURCES);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="section-heading flex max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-left [--text-section-heading:var(--text-section-heading-lg)] focus-visible:ring-1 focus-visible:ring-focus-ring"
          type="button"
        >
          {getContentMenuTitle(value)}
          <LucideIcon.ChevronDown aria-hidden="true" className="shrink-0" size={18} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onValueChange(next as ContentType)}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
