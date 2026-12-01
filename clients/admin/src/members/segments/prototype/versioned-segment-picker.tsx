import { type ComponentProps, useMemo } from 'react';
import { SegmentPicker as SegmentPickerV2 } from '@/members/segments/segment-picker';
import { LOAD_FAIL_SUGGESTION, useFakeResults } from './fake-results';
import { SegmentPicker as SegmentPickerV1 } from './v1/segment-picker';
import { SegmentPicker as SegmentPickerV3 } from './v3/segment-picker';
import { useSegmentVersion } from './version';

const PICKERS = { v1: SegmentPickerV1, v2: SegmentPickerV2, v3: SegmentPickerV3 };

/** Prototype only: the picker in the version chosen from the prototype menu. */
export function SegmentPicker({ suggestions, ...props }: ComponentProps<typeof SegmentPickerV2>) {
  const version = useSegmentVersion();
  const isFake = useFakeResults();
  const Picker = PICKERS[version];
  const offered = useMemo(
    () =>
      version === 'v2' && isFake ? [...(suggestions ?? []), LOAD_FAIL_SUGGESTION] : suggestions,
    [isFake, suggestions, version],
  );
  return <Picker {...props} suggestions={offered} />;
}
