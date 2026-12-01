import type { ComponentProps } from 'react';
import { SegmentPicker as SegmentPickerV2 } from '@/members/segments/segment-picker';
import { SegmentPicker as SegmentPickerV1 } from './v1/segment-picker';
import { SegmentPicker as SegmentPickerV3 } from './v3/segment-picker';
import { useSegmentVersion } from './version';

const PICKERS = { v1: SegmentPickerV1, v2: SegmentPickerV2, v3: SegmentPickerV3 };

/** Prototype only: the picker in the version chosen from the prototype menu. */
export function SegmentPicker(props: ComponentProps<typeof SegmentPickerV2>) {
  const Picker = PICKERS[useSegmentVersion()];
  return <Picker {...props} />;
}
