import {
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { Link } from '@tryghost/admin-x-framework';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useEffect, useState } from 'react';
import {
  type FakeLoading,
  setFakeLoading,
  setFakeResults,
  useFakeLoading,
  useFakeResults,
} from './fake-results';
import {
  type FakeInUse,
  setFakeDeletedSegment,
  setFakeSegmentInUse,
  useFakeDeletedSegment,
  useFakeSegmentInUseSetting,
} from './fake-states';
import {
  SEGMENT_VERSIONS,
  type SegmentVersion,
  setSegmentVersion,
  useSegmentVersion,
} from './version';

/** Prototype only: the beaker in the window's bottom-right corner, shown on hover or focus. */
export function SegmentVersionMenu() {
  const enabled = useFeatureFlag('automationsSegments');
  const [open, setOpen] = useState(false);
  const version = useSegmentVersion();
  const fakeResults = useFakeResults();
  const fakeLoading = useFakeLoading();
  const fakeDeleted = useFakeDeletedSegment();
  const fakeInUse = useFakeSegmentInUseSetting();

  // The canvas stops pointer events before Radix sees them, so outside presses are caught here.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('[data-radix-popper-content-wrapper], [data-testid="prototype-menu"]')) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  if (!enabled) {
    return null;
  }

  return (
    <div
      className="group/prototype fixed right-0 bottom-0 z-40 flex size-16 items-end justify-end p-4"
      data-testid="prototype-menu"
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            aria-label="Prototype"
            className={cn(
              'text-muted-foreground opacity-0 transition-opacity group-hover/prototype:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none',
              open && 'bg-muted opacity-100',
            )}
            size="icon"
            type="button"
            variant="ghost"
          >
            <LucideIcon.FlaskConical strokeWidth={2} />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" aria-label="Prototype" className="w-80" side="top">
          <Stack gap="lg">
            <Inline align="center" gap="sm" justify="between">
              <Text as="h3" size="md" weight="semibold">
                Prototype
              </Text>
              <Link
                className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
                to="/automations/segment-states"
              >
                View UI states
              </Link>
            </Inline>
            <Field>
              <FieldLabel htmlFor="prototype-segment-version">Segment picker</FieldLabel>
              <Select
                value={version}
                onValueChange={(value) => setSegmentVersion(value as SegmentVersion)}
              >
                <SelectTrigger id="prototype-segment-version">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SEGMENT_VERSIONS.map(({ id, label }) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field className="justify-between" orientation="horizontal">
              <FieldLabel htmlFor="prototype-fake-results">Fake filter results</FieldLabel>
              <Switch
                checked={fakeResults}
                id="prototype-fake-results"
                onCheckedChange={setFakeResults}
              />
            </Field>
            <Field data-disabled={!fakeResults || undefined}>
              <FieldLabel htmlFor="prototype-fake-loading">Fake loading</FieldLabel>
              <Select
                disabled={!fakeResults}
                value={fakeLoading}
                onValueChange={(value) => setFakeLoading(value as FakeLoading)}
              >
                <SelectTrigger id="prototype-fake-loading">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="normal">Normal</SelectItem>
                  <SelectItem value="slow">Slow</SelectItem>
                  <SelectItem value="fails">Fails</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field className="justify-between" orientation="horizontal">
              <FieldLabel htmlFor="prototype-fake-deleted">Fake deleted segment</FieldLabel>
              <Switch
                checked={fakeDeleted}
                id="prototype-fake-deleted"
                onCheckedChange={setFakeDeletedSegment}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="prototype-fake-in-use">Fake segment in use</FieldLabel>
              <Select
                value={fakeInUse}
                onValueChange={(value) => setFakeSegmentInUse(value as FakeInUse)}
              >
                <SelectTrigger id="prototype-fake-in-use">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">Off</SelectItem>
                  <SelectItem value="one">By 1 automation</SelectItem>
                  <SelectItem value="several">By 3 automations</SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription>Try deleting a segment from Members</FieldDescription>
            </Field>
          </Stack>
        </PopoverContent>
      </Popover>
    </div>
  );
}
