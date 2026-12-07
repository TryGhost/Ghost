import PickerOption from './picker-option';
import React from 'react';
import { Stack } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';

export type StepPickerType = 'wait' | 'send_email';

interface StepPickerProps {
  onPick: (type: StepPickerType) => void;
}

const StepPicker: React.FC<StepPickerProps> = ({ onPick }) => (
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
