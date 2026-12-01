import moment from 'moment-timezone';
import { useRef, useState } from 'react';
import {
  Calendar,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';

const DATE_FORMAT = 'YYYY-MM-DD';

interface CommentsRangeDateFieldProps {
  errorId?: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
}

export function CommentsRangeDateField({
  errorId,
  id,
  value,
  onChange,
}: CommentsRangeDateFieldProps) {
  const [draft, setDraft] = useState(value);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarFrom, setCalendarFrom] = useState<'field' | 'button'>('button');
  const inputRef = useRef<HTMLInputElement>(null);
  const interactedOutside = useRef(false);
  const restoringFocus = useRef(false);
  const date = moment(draft, DATE_FORMAT, true);
  const selected = date.isValid() ? date.toDate() : undefined;

  const openFromField = () => {
    if (!calendarOpen && !restoringFocus.current) {
      interactedOutside.current = false;
      setCalendarFrom('field');
      setCalendarOpen(true);
    }
  };

  return (
    <Popover
      open={calendarOpen}
      onOpenChange={(open) => {
        if (open) {
          interactedOutside.current = false;
          setCalendarFrom('button');
        }
        setCalendarOpen(open);
      }}
    >
      <PopoverAnchor>
        <InputGroup>
          <InputGroupAddon>
            <PopoverTrigger asChild>
              <InputGroupButton aria-label="Open calendar" size="icon-xs">
                <LucideIcon.CalendarDays aria-hidden="true" />
              </InputGroupButton>
            </PopoverTrigger>
          </InputGroupAddon>
          <InputGroupInput
            ref={inputRef}
            aria-describedby={errorId}
            aria-invalid={errorId ? true : undefined}
            autoComplete="off"
            className="min-w-0"
            id={id}
            inputMode="numeric"
            placeholder={DATE_FORMAT}
            type="text"
            value={draft}
            onBlur={(event) => onChange(event.currentTarget.value)}
            onChange={(event) => {
              setDraft(event.currentTarget.value);
              setCalendarFrom('field');
              setCalendarOpen(false);
            }}
            onClick={openFromField}
            onFocus={openFromField}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                setCalendarOpen(false);
              }
            }}
          />
        </InputGroup>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        aria-label="Choose date"
        className="w-auto p-0"
        sideOffset={0}
        onCloseAutoFocus={(event) => {
          if (calendarFrom === 'field') {
            event.preventDefault();
            if (!interactedOutside.current && document.activeElement === document.body) {
              restoringFocus.current = true;
              inputRef.current?.focus({ preventScroll: true });
              restoringFocus.current = false;
            }
          }
        }}
        onInteractOutside={(event) => {
          if (event.target === inputRef.current) {
            event.preventDefault();
          } else {
            interactedOutside.current = true;
          }
        }}
        onOpenAutoFocus={(event) => {
          if (calendarFrom === 'field') {
            event.preventDefault();
          }
        }}
      >
        <Calendar
          autoFocus={calendarFrom === 'button'}
          captionLayout="dropdown-months"
          defaultMonth={selected}
          mode="single"
          selected={selected}
          onSelect={(day) => {
            const next = day ? moment(day).format(DATE_FORMAT) : '';
            setDraft(next);
            onChange(next);
            setCalendarOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
