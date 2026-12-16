import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tryghost/shade/components';
import AnalyticsOptionSheet from '@/shared/analytics/analytics-option-sheet';
import { LucideIcon, cn } from '@tryghost/shade/utils';

const plainTrigger =
  'group-has-[[data-table-empty]]/ranking:hidden hover:bg-transparent enabled:active:bg-transparent enabled:aria-expanded:bg-transparent enabled:active:shadow-none enabled:aria-expanded:shadow-none';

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
      <AnalyticsOptionSheet
        options={options}
        title={title}
        trigger={
          <Button
            aria-label={title}
            className={cn('shrink-0 items-start justify-end', plainTrigger, sheetTriggerClassName)}
            size="icon"
            variant="ghost"
          >
            <LucideIcon.ArrowUpDown className="size-4" />
          </Button>
        }
        value={value}
        onValueChange={onValueChange}
      />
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
