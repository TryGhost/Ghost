import React from 'react';
import { BarChartLoadingIndicator } from '@tryghost/shade/components';
import { Section, StatList, StatRow } from './section';
import { centsToDollars } from '@/shared/analytics/chart-helpers';
import { formatNumber } from '@tryghost/shade/utils';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Post analytics Overview's Growth, in the main column with Web and
// Newsletter performance (it was in the right column, sidebar.tsx, among the
// post's details): the section title links to the Growth tab, then free
// members, paid members and MRR impact as stacked rows, the same as
// Newsletter performance's, beside it.

interface GrowthSectionProps {
  postId: string;
  isLoading: boolean;
  paidMembersEnabled: boolean;
  totals?: { free_members?: number; paid_members?: number; mrr?: number };
  currencySymbol: string;
}

const GrowthSection: React.FC<GrowthSectionProps> = ({
  postId,
  isLoading,
  paidMembersEnabled,
  totals,
  currencySymbol,
}) => (
  <Section
    href={`#/posts/analytics/${postId}/growth`}
    id="post-growth-heading"
    testId="growth"
    title="Growth"
  >
    {isLoading ? (
      <div className="flex min-h-[80px] items-center justify-center">
        <BarChartLoadingIndicator />
      </div>
    ) : (
      <StatList>
        <StatRow label="Free members">{formatNumber(totals?.free_members || 0)}</StatRow>
        {paidMembersEnabled && (
          <>
            <StatRow label="Paid members">{formatNumber(totals?.paid_members || 0)}</StatRow>
            <StatRow label="MRR impact">
              {currencySymbol}
              {formatNumber(centsToDollars(totals?.mrr || 0))}
            </StatRow>
          </>
        )}
      </StatList>
    )}
  </Section>
);

export default GrowthSection;
