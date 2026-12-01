import React, { useEffect, useId, useRef, useState } from 'react';
import moment from 'moment-timezone';
import {
  Button,
  Label,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectValue,
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { PageHeader } from '@tryghost/shade/patterns';
import { LucideIcon, cn, formatDisplayDate } from '@tryghost/shade/utils';
import { STATS_RANGES, STATS_RANGE_OPTIONS } from '@/shared/analytics/constants';
import { getTodayInTimezone } from '@/shared/filters';
import {
  type CommentsCustomRange,
  DEFAULT_COMMENTS_ANALYTICS_RANGE,
  getCommentsStatsSearchParams,
  parseCommentsCustomRange,
} from './comments-analytics-helpers';
import { CommentsRangeDateField } from './comments-range-date-field';

// The group paints the ghost button surface while each action keeps its own focus ring.
const groupedActionClassName =
  'hover:bg-transparent enabled:active:bg-transparent enabled:active:shadow-none enabled:aria-expanded:bg-transparent enabled:aria-expanded:shadow-none';

function getRangeError(from: string, to: string, today: string) {
  const invalidFrom = !moment(from, 'YYYY-MM-DD', true).isValid();
  const invalidTo = !moment(to, 'YYYY-MM-DD', true).isValid();
  if (invalidFrom || invalidTo) {
    return { message: 'Enter valid dates as YYYY-MM-DD.', from: invalidFrom, to: invalidTo };
  }
  if (from > to) {
    return { message: 'Start date must be on or before end date.', from: true, to: false };
  }
  if (to > today) {
    return { message: 'End date must be today or earlier.', from: false, to: true };
  }
  return { message: 'Choose a shorter date range.', from: true, to: true };
}

interface CommentsDateRangeSelectProps {
  range: number;
  customRange?: CommentsCustomRange;
  timezone: string;
  onRangeChange: (range: number) => void;
  onCustomRangeChange: (range: CommentsCustomRange) => void;
}

const CommentsDateRangeSelect: React.FC<CommentsDateRangeSelectProps> = ({
  range,
  customRange,
  timezone,
  onRangeChange,
  onCustomRangeChange,
}) => {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const openCustomRangeOnClose = useRef(false);
  const focusPresetsAfterClear = useRef(false);
  const [from, setFromState] = useState('');
  const [to, setToState] = useState('');
  // Submit reads the latest dates from refs: a typed date commits when its
  // input blurs, which happens inside submit()
  const fromRef = useRef('');
  const toRef = useRef('');
  const setFrom = (value: string) => {
    fromRef.current = value;
    setFromState(value);
  };
  const setTo = (value: string) => {
    toRef.current = value;
    setToState(value);
  };
  const today = getTodayInTimezone(timezone);
  const parsedRange = parseCommentsCustomRange(from, to, timezone);
  const rangeError = from && to && !parsedRange ? getRangeError(from, to, today) : undefined;
  const errorId = `${id}-error`;

  useEffect(() => {
    if (!customRange && focusPresetsAfterClear.current) {
      focusPresetsAfterClear.current = false;
      triggerRef.current?.focus();
    }
  }, [customRange]);

  const submit = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const submitted = parseCommentsCustomRange(fromRef.current, toRef.current, timezone);
    if (submitted) {
      onCustomRangeChange(submitted);
      setOpen(false);
    }
  };

  const prepareCustomRange = () => {
    if (customRange) {
      setFrom(customRange.from);
      setTo(customRange.to);
      return;
    }

    const current = getCommentsStatsSearchParams(
      range === STATS_RANGES.allTime.value ? STATS_RANGES.last30Days.value : range,
      timezone,
    );
    setFrom(current.date_from ?? today);
    setTo(current.date_to);
  };

  const formattedRange = customRange
    ? `${formatDisplayDate(customRange.from)} – ${formatDisplayDate(customRange.to)}`
    : undefined;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          prepareCustomRange();
        }
        setOpen(next);
      }}
    >
      {formattedRange ? (
        <PopoverAnchor asChild>
          <Inline
            className="rounded-full transition-colors hover:bg-button-ghost-hover has-[:active]:bg-button-ghost-hover has-[:active]:shadow-control-pressed has-[[aria-expanded=true]]:bg-button-ghost-hover has-[[aria-expanded=true]]:shadow-control-pressed"
            gap="none"
          >
            <PopoverTrigger asChild>
              <PageHeader.Action
                ref={triggerRef}
                className={cn(groupedActionClassName, 'rounded-e-none pe-1.5')}
                label={`Date range, ${formattedRange}`}
                tooltip={false}
                type="button"
              >
                <LucideIcon.Calendar />
                <span className="sm:hidden">Custom range</span>
                <span className="hidden sm:inline">{formattedRange}</span>
              </PageHeader.Action>
            </PopoverTrigger>
            <PageHeader.Action
              className={cn(
                groupedActionClassName,
                'w-auto rounded-s-none ps-1.5 pe-2.5 text-muted-foreground',
              )}
              label="Clear custom date range"
              type="button"
              iconOnly
              onClick={() => {
                setOpen(false);
                focusPresetsAfterClear.current = true;
                onRangeChange(DEFAULT_COMMENTS_ANALYTICS_RANGE);
              }}
            >
              <LucideIcon.CircleX className="fill-current [&>path]:stroke-background" />
            </PageHeader.Action>
          </Inline>
        </PopoverAnchor>
      ) : (
        <Select
          value={String(range)}
          onValueChange={(value) => {
            if (value === 'custom') {
              prepareCustomRange();
              openCustomRangeOnClose.current = true;
            } else {
              onRangeChange(Number(value));
            }
          }}
        >
          <PopoverAnchor asChild>
            <PageHeader.SelectTrigger ref={triggerRef} label="Date range" tooltip={false}>
              <LucideIcon.Calendar />
              <SelectValue />
            </PageHeader.SelectTrigger>
          </PopoverAnchor>
          <SelectContent
            align="end"
            onCloseAutoFocus={(event) => {
              if (openCustomRangeOnClose.current) {
                // Let the Select release focus before the custom range popover takes it.
                event.preventDefault();
                openCustomRangeOnClose.current = false;
                setOpen(true);
              }
            }}
          >
            <SelectGroup>
              <SelectLabel>Period</SelectLabel>
              {STATS_RANGE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>
                  {option.name}
                </SelectItem>
              ))}
              <SelectItem value="custom">Custom range</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
      <PopoverContent
        ref={popoverRef}
        align="end"
        aria-label="Custom date range"
        className="max-h-(--radix-popover-content-available-height) w-64 max-w-(--radix-popover-content-available-width) overflow-y-auto p-3"
        collisionPadding={8}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement === document.body) {
            triggerRef.current?.focus();
          }
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          popoverRef.current?.focus({ preventScroll: true });
        }}
      >
        <form
          // Enter in a field submits here: implicit submission does nothing
          // while Apply is disabled, before the typed date has committed.
          // An Enter that confirms IME composition only ends the composition.
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing &&
              event.target instanceof HTMLInputElement
            ) {
              event.preventDefault();
              submit();
            }
          }}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Stack gap="md">
            <Stack gap="xs">
              <Label htmlFor={`${id}-from`}>Start date</Label>
              <CommentsRangeDateField
                errorId={rangeError?.from ? errorId : undefined}
                id={`${id}-from`}
                value={from}
                onChange={setFrom}
              />
            </Stack>
            <Stack gap="xs">
              <Label htmlFor={`${id}-to`}>End date</Label>
              <CommentsRangeDateField
                errorId={rangeError?.to ? errorId : undefined}
                id={`${id}-to`}
                value={to}
                onChange={setTo}
              />
            </Stack>
            {rangeError && (
              <Text id={errorId} role="alert" size="sm" tone="secondary">
                {rangeError.message}
              </Text>
            )}
            <Inline gap="sm" justify="end">
              <Button size="sm" type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button disabled={!parsedRange} size="sm" type="submit">
                Apply
              </Button>
            </Inline>
          </Stack>
        </form>
      </PopoverContent>
    </Popover>
  );
};

export default CommentsDateRangeSelect;
