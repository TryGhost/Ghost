import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { LucideIcon, cn } from '@tryghost/shade/utils';

const plainTrigger =
  'hover:bg-transparent enabled:active:bg-transparent enabled:aria-expanded:bg-transparent enabled:active:shadow-none enabled:aria-expanded:shadow-none';

interface SortMenuProps<T extends string> {
  title: string;
  value: T;
  options: { value: T; label: string }[];
  onValueChange: (value: T) => void;
  sheetTriggerClassName: string;
  selectTriggerClassName: string;
}

export default function SortMenu<T extends string>({
  title,
  value,
  options,
  onValueChange,
  sheetTriggerClassName,
  selectTriggerClassName,
}: SortMenuProps<T>) {
  return (
    <>
      <Sheet>
        <SheetTrigger asChild>
          <Button
            aria-label={title}
            className={cn('shrink-0 items-start justify-end', plainTrigger, sheetTriggerClassName)}
            size="icon"
            variant="ghost"
          >
            <LucideIcon.ArrowUpDown className="size-4" />
          </Button>
        </SheetTrigger>
        <SheetContent aria-describedby={undefined} side="bottom">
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
                    <span>{option.label}</span>
                    {value === option.value && <LucideIcon.Check className="size-4 shrink-0" />}
                  </button>
                </SheetClose>
              ))}
            </Stack>
          </Stack>
        </SheetContent>
      </Sheet>
      <Select value={value} onValueChange={(nextValue) => onValueChange(nextValue as T)}>
        <SelectTrigger
          aria-label={title}
          className={cn('h-auto w-fit shrink-0 gap-1.5 p-0', plainTrigger, selectTriggerClassName)}
          showChevron={false}
          variant="ghost"
        >
          <LucideIcon.ArrowUpDown className="size-4" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
