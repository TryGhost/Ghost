import React from 'react';
import { Button, LoadingIndicator } from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';

/** Shown while Ghost fetches and checks the app's manifest. */
export const Loading: React.FC<{ onCancel: () => void }> = ({ onCancel }) => (
  <Stack align="center" className="py-6" gap="md" role="status">
    <LoadingIndicator size="md" />
    <Text size="sm" tone="secondary">
      Loading app details…
    </Text>
    <Button variant="outline" onClick={onCancel}>
      Cancel
    </Button>
  </Stack>
);
