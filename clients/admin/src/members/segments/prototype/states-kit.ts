// PROTOTYPE ONLY (NY-1836): what the segment UI states page needs from the members domain. Don't
// merge.
export { SegmentBuilderInline, StatesData, StatesScope } from './states-components';
export { SegmentList } from '@/members/segments/segment-list';
export { ALL_SEGMENT_SUGGESTIONS } from '@/members/segments/segment-suggestions';
export { SegmentTriggersAutomationsText } from '@/members/segments/delete-segment-dialog';
export { SegmentAutomationChangesText } from '@/members/segments/update-segment-dialog';
export { UsedIn } from '@/members/segments/used-in';
export { SegmentPicker as SegmentPickerV1 } from './v1/segment-picker';
export { SegmentPicker as SegmentPickerV3 } from './v3/segment-picker';
export { useStandInAutomations } from './fake-states';
export { EMPTY_SEGMENT, FEW_SEGMENTS, MANY_SEGMENTS, VIPS } from './states-data';
