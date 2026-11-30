import React from 'react';
import { Button } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';

export type StepPickerType = 'wait' | 'send_email';

interface StepPickerProps {
  onPick: (type: StepPickerType) => void;
}

interface PickerOptionProps {
  icon: React.ElementType;
  label: string;
  description: string;
  onClick: () => void;
}

// Laid out like the new automation's trigger picker, so both pickers read as one pattern.
const PickerOption: React.FC<PickerOptionProps> = ({ icon: Icon, label, description, onClick }) => (
  <Button
    className="group h-auto w-full justify-start rounded-md p-4 text-left whitespace-normal"
    type="button"
    variant="ghost"
    onClick={onClick}
  >
    <Inline align="start" gap="md">
      <Inline
        className="size-9 shrink-0 rounded-md bg-muted group-hover:bg-button-ghost-hover"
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

const StepPicker: React.FC<StepPickerProps> = ({ onPick }) => (
  // The menu pads 8px around the rows, and each row pads 16px inside.
  <Stack data-testid="step-picker" gap="none">
    <PickerOption
      description="Send an email"
      icon={LucideIcon.Mail}
      label="Email"
      onClick={() => onPick('send_email')}
    />
    <PickerOption
      description="Add a delay before the next step"
      icon={LucideIcon.Clock}
      label="Wait"
      onClick={() => onPick('wait')}
    />
  </Stack>
);

export default StepPicker;
