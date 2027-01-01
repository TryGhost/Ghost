import React from 'react';
import { Stack, Text } from '@tryghost/shade/primitives';
import { splitChanges } from '@tryghost/app-contracts';
import type { AppInstallationPreview } from '@tryghost/admin-x-framework/api/app-installations';
import { NoticeBanner, ReviewHeader } from './review-header';
import { AccessIndicator } from '@/apps/components/access-indicator';
import { ManifestChanges } from '@/apps/components/manifest-changes';
import { SectionEyebrow } from '@/apps/components/section-eyebrow';
import { CapabilitySummary } from '@/apps/components/surface-icon';
import { describeChanges } from '@/apps/lib/changes';
import { ConsentCard } from '@/shared/consent-screen';

interface ReviewProps {
  preview: AppInstallationPreview;
  notice?: string;
  isConfirming: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

/**
 * An app for the publisher to install, or, when the site has it, its changes to approve, as
 * Ghost fetched it.
 */
export const Review: React.FC<ReviewProps> = ({
  preview,
  notice,
  isConfirming,
  onClose,
  onConfirm,
}) => {
  const { manifest, installation } = preview;
  // Scope changes are marked in the access list, not rows among the fields.
  const { fields, scopes } = splitChanges(installation?.changes ?? []);
  const rows = installation ? describeChanges(installation, preview, fields) : [];
  const current = installation ?? preview;
  return (
    <ConsentCard
      action={installation ? 'Approve changes' : 'Install'}
      busy={isConfirming}
      identity={
        <>
          <ReviewHeader app={current} />
          <CapabilitySummary manifest={current.manifest} />
        </>
      }
      onCancel={onClose}
      onConfirm={onConfirm}
    >
      <NoticeBanner notice={notice} />
      <Stack gap="xs">
        <Text as="h2" size="xl" weight="semibold">
          {installation ? 'Review changes' : 'Install for this publication'}
        </Text>
        <Text size="sm" tone="secondary">
          {installation
            ? 'These changes apply to everyone who uses this app.'
            : 'The owner and administrators can use this app without approving it again.'}
        </Text>
      </Stack>
      {rows.length > 0 && (
        <Stack gap="sm">
          <SectionEyebrow>What changed</SectionEyebrow>
          <ManifestChanges rows={rows} />
        </Stack>
      )}
      <AccessIndicator
        changes={scopes}
        manifest={manifest}
        reviewingUpdate={Boolean(installation)}
      />
    </ConsentCard>
  );
};
