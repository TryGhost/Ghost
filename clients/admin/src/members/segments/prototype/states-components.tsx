// PROTOTYPE ONLY (NY-1836): the members side of the segment UI states page. Don't merge.
import { Dialog } from '@tryghost/shade/components';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { SegmentBuilderBody } from '@/members/segments/segment-builder';
import { useSegmentBuilder } from '@/members/segments/use-segment-builder';
import type { SegmentSuggestion } from '@/members/segments/segment-suggestions';
import { FakeApi } from './fake-api';
import { type StatesApiOptions, statesApi } from './states-data';
import { StatesScopeContext } from './states-scope';

/** The page's own ground: made-up data, and none of the prototype menu's switches. */
export function StatesScope({ children }: { children: ReactNode }) {
  return <StatesScopeContext.Provider value>{children}</StatesScopeContext.Provider>;
}

/** One example's made-up data, for as long as it is shown. */
export function StatesData({
  options,
  children,
}: {
  options?: StatesApiOptions;
  children: ReactNode;
}) {
  const [handler] = useState(() => statesApi(options));
  return <FakeApi handler={handler}>{children}</FakeApi>;
}

/** Shade's dialog panel, laid out in place on the page rather than over it. */
const INLINE_DIALOG_CLASS =
  'grid w-full max-w-[600px] gap-6 rounded-lg bg-surface-elevated-2 p-6 shadow-lg';

/**
 * The create segment dialog in place, started from a suggestion if there is one, and with
 * `submit`, already sent once so it opens on the result.
 */
export function SegmentBuilderInline({
  suggestions,
  start,
  submit = false,
}: {
  suggestions?: SegmentSuggestion[];
  start?: SegmentSuggestion;
  submit?: boolean;
}) {
  const builder = useSegmentBuilder({
    onDone: () => toast('Prototype: the segment is created and chosen as the trigger'),
  });
  const started = useRef(false);
  useEffect(() => {
    if (start && !started.current) {
      started.current = true;
      builder.pick(start);
    }
  }, [builder, start]);
  // Once the suggestion's filter is in, Create is pressed for you.
  const submitted = useRef(false);
  const filter = builder.conditions.filter;
  useEffect(() => {
    if (submit && filter && !submitted.current) {
      submitted.current = true;
      void builder.save();
    }
  }, [builder, filter, submit]);

  return (
    // The dialog's context without its overlay, so its title and description work in place.
    <Dialog open onOpenChange={() => {}}>
      <div aria-label="Create segment" className={INLINE_DIALOG_CLASS} role="group">
        <SegmentBuilderBody
          builder={builder}
          suggestions={suggestions}
          onCancel={() => toast('Prototype: the dialog closes')}
        />
      </div>
    </Dialog>
  );
}
