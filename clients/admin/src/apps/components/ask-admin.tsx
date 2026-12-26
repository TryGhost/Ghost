import React from 'react';
import { Button } from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { ConsentMessage, ConsentScreen } from '@/shared/consent-screen';

export const AskAdmin: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <ConsentScreen testId="app-install-not-allowed-dialog" onCancel={onClose}>
    <ConsentMessage>
      <Stack gap="sm">
        <Text as="h1" size="xl" weight="semibold">
          Ask an administrator to install this app
        </Text>
        <Text tone="secondary">
          Only the site owner and administrators can install apps. Ask one of them to install it for
          you.
        </Text>
      </Stack>
      <Button onClick={onClose}>OK</Button>
    </ConsentMessage>
  </ConsentScreen>
);
