import type { ComponentProps } from 'react';
import { SegmentPicker as SegmentPickerV2 } from '@/members/segments/segment-picker';
import { SegmentPicker as SegmentPickerV1 } from './v1/segment-picker';
import { useSegmentVersion } from './version';

/** Prototype only: the picker in the version chosen from the prototype menu. */
export function SegmentPicker(props: ComponentProps<typeof SegmentPickerV2>) {
  return useSegmentVersion() === 'v1' ? (
    <SegmentPickerV1 {...props} />
  ) : (
    <SegmentPickerV2 {...props} />
  );
}
