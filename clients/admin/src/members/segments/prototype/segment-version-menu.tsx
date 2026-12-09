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
import { Link, useNavigate } from '@tryghost/admin-x-framework';
import { useBrowseSegments } from '@tryghost/admin-x-framework/api/segments';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useState } from 'react';
import {
  addDemoSegmentAutomation,
  clearFakeSegmentAutomations,
  installFakeSegmentSaves,
  setFakeSegmentSaves,
  useFakeSegmentAutomationCount,
  useFakeSegmentSaves,
} from './fake-automation-saves';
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

/**
 * Prototype only: the beaker in the window's bottom-right corner, shown on hover or focus. Above
 * the automation editor, which covers the window at z-50.
 */
export function SegmentVersionMenu() {
  const enabled = useFeatureFlag('automationsSegments');
  const [open, setOpen] = useState(false);
  const version = useSegmentVersion();
  const fakeResults = useFakeResults();
  const fakeLoading = useFakeLoading();
  const fakeDeleted = useFakeDeletedSegment();
  const fakeInUse = useFakeSegmentInUseSetting();
  const fakeSaves = useFakeSegmentSaves();
  const fakeAutomationCount = useFakeSegmentAutomationCount();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const segments = useBrowseSegments({ enabled, defaultErrorHandler: false });
  const segmentList = segments.data?.segments ?? [];
  const demoSegment =
    segmentList.find(({ name }) => /vip/i.test(name)) ?? segmentList.at(0) ?? null;
  // Lists and editors read again, with or without the automations kept in this browser.
  const refreshAutomations = () =>
    void queryClient.invalidateQueries({ queryKey: ['AutomationsResponseType'] });

  // Before the screens' first requests, which run in their effects.
  useLayoutEffect(() => {
    if (enabled) {
      installFakeSegmentSaves();
    }
  }, [enabled]);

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
      className="group/prototype fixed right-0 bottom-0 z-[60] flex size-16 items-end justify-end p-4"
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
            <Field>
              <Inline align="center" justify="between">
                <FieldLabel htmlFor="prototype-fake-saves">
                  Fake saving segment automations
                </FieldLabel>
                <Switch
                  checked={fakeSaves}
                  id="prototype-fake-saves"
                  onCheckedChange={(on) => {
                    setFakeSegmentSaves(on);
                    refreshAutomations();
                  }}
                />
              </Inline>
              <FieldDescription>
                Core can’t save them yet, so they’re kept in this browser.{' '}
                {fakeAutomationCount === 0 ? 'None saved' : `${fakeAutomationCount} saved`}
              </FieldDescription>
              <Button
                className="self-start"
                disabled={!fakeSaves || !demoSegment}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => {
                  if (!demoSegment) {
                    return;
                  }
                  const id = addDemoSegmentAutomation(demoSegment);
                  refreshAutomations();
                  setOpen(false);
                  navigate(`/automations/${id}`);
                }}
              >
                Add demo automation with runs
              </Button>
              <FieldDescription>
                {demoSegment
                  ? `Active, triggered by “${demoSegment.name}”, with 12 members’ runs`
                  : 'Create a segment first'}
              </FieldDescription>
              {fakeAutomationCount > 0 && (
                <Button
                  className="self-start"
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => {
                    clearFakeSegmentAutomations();
                    refreshAutomations();
                  }}
                >
                  Delete saved segment automations
                </Button>
              )}
            </Field>
          </Stack>
        </PopoverContent>
      </Popover>
    </div>
  );
}
