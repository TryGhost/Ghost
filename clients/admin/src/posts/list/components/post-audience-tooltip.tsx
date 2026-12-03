import { Tooltip, TooltipContent, TooltipTrigger } from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { useBrowseLabelsInfinite } from '@tryghost/admin-x-framework/api/labels';
import { useBrowseSegments } from '@tryghost/admin-x-framework/api/segments';
import { postAudiencePanel } from '@tryghost/test-data/selectors/posts';
import {
  NAMED_LIMIT,
  getAudienceBreakdown,
  type AudienceSegments,
} from '@/posts/list/scheduled-audience';
import { buildQuotedListFilter } from '@/shared/filter-sources';
import { useBrowseAllPaidTiers } from '@/shared/use-browse-all-paid-tiers';
import { useState, type ReactElement } from 'react';

/** A failed lookup falls back to counts; it isn't worth a toast. */
const QUIET = { defaultErrorHandler: false } as const;

/** Leave room for the endpoint and other query parameters in a browser-safe URL. */
const MAX_LABEL_FILTER_LENGTH = 1500;

function useAudienceLookup(segments: AudienceSegments) {
  const tiersQuery = useBrowseAllPaidTiers({
    ...QUIET,
    enabled: segments.tierSlugs.length + segments.tierIds.length > 0,
  });

  const memberSegmentsQuery = useBrowseSegments({
    ...QUIET,
    enabled: segments.memberSegmentSlugs.length > 0,
  });

  const labelFilter = buildQuotedListFilter('slug', segments.labelSlugs) ?? '';
  const canLoadLabelNames = labelFilter.length <= MAX_LABEL_FILTER_LENGTH;

  // Only the names the tooltip shows: the server sorts and stops at the limit,
  // so an ordinary post fetches three. For an exceptionally large selection,
  // omit names and show the accurate label count rather than creating a URL
  // that a browser or proxy may reject.
  const labelsQuery = useBrowseLabelsInfinite({
    ...QUIET,
    enabled: segments.labelSlugs.length > 0 && canLoadLabelNames,
    searchParams: {
      // Empty only when there are no labels, and then the query is off.
      filter: labelFilter,
      order: 'name asc',
      limit: String(NAMED_LIMIT),
    },
  });

  return {
    paidTiers: tiersQuery.data?.tiers ?? null,
    tiersComplete: tiersQuery.isComplete,
    memberSegments: memberSegmentsQuery.data?.segments ?? null,
    labelNames: labelsQuery.data ? labelsQuery.data.labels.map((label) => label.name) : null,
  };
}

/**
 * Mounted only while the tooltip is open, so nothing is fetched until someone
 * hovers or focuses the trigger. The lookup stays above Radix Content because
 * Radix renders its children twice (the visible panel and an accessible copy).
 */
function AudienceBreakdownContent({ segments }: { segments: AudienceSegments }) {
  const lines = getAudienceBreakdown(segments, useAudienceLookup(segments));

  return (
    <TooltipContent className="pointer-events-none max-w-[300px]" side="top" variant="white">
      <Stack className="gap-0.5" data-testid={postAudiencePanel}>
        {lines.map((line) => (
          <div key={line} className="break-words">
            {line}
          </div>
        ))}
      </Stack>
    </TooltipContent>
  );
}

interface PostAudienceTooltipProps {
  segments: AudienceSegments;
  children: ReactElement;
}

/**
 * Names the tiers, member segments and labels behind "specific members", in the same white
 * tooltip, with the same delay, as the posts header controls and the row's
 * own action button.
 */
export function PostAudienceTooltip({ segments, children }: PostAudienceTooltipProps) {
  const [open, setOpen] = useState(false);

  return (
    <Tooltip delayDuration={1000} open={open} disableHoverableContent onOpenChange={setOpen}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {/* `pointer-events-none` because the tooltip portals out of the row:
          moving onto it would end the row's hover and take the detail, and
          this tooltip, with it. */}
      {open ? <AudienceBreakdownContent segments={segments} /> : null}
    </Tooltip>
  );
}
