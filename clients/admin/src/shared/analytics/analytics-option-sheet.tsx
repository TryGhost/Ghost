import type { ReactElement } from 'react';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';

interface AnalyticsOptionSheetProps<T extends string | number> {
  title: string;
  trigger: ReactElement;
  value: T | null | undefined;
  options: { value: T; label: string }[];
  onValueChange: (value: T) => void;
}

export default function AnalyticsOptionSheet<T extends string | number>({
  title,
  trigger,
  value,
  options,
  onValueChange,
}: AnalyticsOptionSheetProps<T>) {
  return (
    <Sheet>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        aria-describedby={undefined}
        className="max-h-dvh overflow-y-auto"
        side="bottom"
      >
        <Stack gap="md">
          <SheetTitle className="pr-6">{title}</SheetTitle>
          <Stack gap="none">
            {options.map((option) => (
              <SheetClose key={option.value} asChild>
                <button
                  aria-pressed={value === option.value}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xs py-3 text-left text-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  type="button"
                  onClick={() => onValueChange(option.value)}
                >
                  <span className="min-w-0 wrap-anywhere">{option.label}</span>
                  {value === option.value && <LucideIcon.Check className="size-4 shrink-0" />}
                </button>
              </SheetClose>
            ))}
          </Stack>
        </Stack>
      </SheetContent>
    </Sheet>
  );
}
