import React from 'react';
import { Badge, Banner } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import type { AppManifest } from '@tryghost/admin-x-framework/api/app-installations';
import { AppIcon, type AppIconSource } from '@/apps/components/app-icon';
import { AppAuthor, UnverifiedDeveloperBadge } from '@/apps/components/app-author';

/**
 * Who made the app: the same for installing and approving, with a badge while Ghost hasn’t
 * verified them. Where it runs is listed with what it can access, as a place it sends data to.
 */
const AppIdentity: React.FC<{ manifest: AppManifest }> = ({ manifest }) => {
  return (
    <Inline gap="xs" wrap>
      <Text as="span" size="sm" tone="secondary">
        By <AppAuthor manifest={manifest} emphasised />
      </Text>
      <UnverifiedDeveloperBadge manifest={manifest} />
      {manifest.development && (
        <Badge data-testid="app-development-badge" variant="secondary">
          Development
        </Badge>
      )}
    </Inline>
  );
};

// During an update keep the approved identity here and show proposed changes separately.
export const ReviewHeader: React.FC<{ app: AppIconSource }> = ({ app }) => (
  <Stack align="start" gap="md">
    <AppIcon app={app} size="xl" />
    <Stack gap="sm">
      <Text as="h1" size="2xl" weight="semibold">
        {app.manifest.name}
      </Text>
      <AppIdentity manifest={app.manifest} />
    </Stack>
    <Text size="sm" tone="secondary">
      {app.manifest.description}
    </Text>
  </Stack>
);

/** Shown on a review that replaced the one the publisher was looking at. */
export const REVIEW_CHANGED =
  'This app has changed since you opened it. Review the latest version before continuing.';

/** Why this review replaced the one the publisher was looking at. */
export const NoticeBanner: React.FC<{ notice?: string }> = ({ notice }) =>
  notice ? (
    <Banner data-testid="app-install-notice" role="alert" size="md" variant="info">
      <Text as="p" size="sm">
        {notice}
      </Text>
    </Banner>
  ) : null;
