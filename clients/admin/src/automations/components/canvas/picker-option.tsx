import React from 'react';
import { Button } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';

interface PickerOptionProps {
  icon: React.ElementType;
  label: string;
  description: string;
  onClick: () => void;
}

// The row both the trigger picker and the add-step menu list their options in.
const PickerOption: React.FC<PickerOptionProps> = ({ icon: Icon, label, description, onClick }) => (
  <Button
    className="group/option h-auto w-full justify-start p-4 text-left whitespace-normal"
    shape="rounded"
    type="button"
    variant="ghost"
    onClick={onClick}
  >
    <Inline align="start" gap="md">
      {/* Translucent on hover, so it stands out from the hovered row in light and dark mode. */}
      <Inline
        className="size-9 shrink-0 rounded-md bg-muted group-hover/option:bg-muted-foreground/10"
        justify="center"
      >
        <Icon className="size-4" />
      </Inline>
      <Stack gap="none">
        <Text weight="medium">{label}</Text>
        <Text size="sm" tone="secondary">
          {description}
        </Text>
      </Stack>
    </Inline>
  </Button>
);

export default PickerOption;
