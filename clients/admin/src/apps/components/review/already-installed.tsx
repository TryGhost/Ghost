import React from 'react';
import { Button } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { ConsentMessage } from '@/shared/consent-screen';
import type { PreviewedInstallation } from '@tryghost/admin-x-framework/api/app-installations';
import { AppIcon } from '@/apps/components/app-icon';

/**
 * The site has this app from this install link, so there's nothing to install. Its page shows the
 * app, or the review of whatever waits for approval.
 */
export const AlreadyInstalled: React.FC<{
  installation: PreviewedInstallation;
  onClose: () => void;
  onOpen: () => void;
}> = ({ installation, onClose, onOpen }) => (
  <ConsentMessage>
    <Stack gap="sm">
      <Inline gap="md">
        <AppIcon app={installation} size="lg" />
        <Text as="h1" size="xl" weight="semibold">
          {installation.manifest.name} is already installed
        </Text>
      </Inline>
      <Text as="p" tone="secondary">
        There’s nothing to install. You can open it from here.
      </Text>
    </Stack>
    <Inline gap="sm" justify="end">
      <Button variant="outline" onClick={onClose}>
        Cancel
      </Button>
      <Button onClick={onOpen}>Open</Button>
    </Inline>
  </ConsentMessage>
);
