/**
 * Public surface of the members domain, consumed by the admin shell
 * (clients/admin/src/routes.tsx), the layout, and other domains. Everything
 * else in this domain is internal.
 */
export { membersRouteChildren } from './routes';
export const lazyMemberActivityScreen = () => import('./activity/member-activity');
export { buildMembersUrl } from './member-route';
export { formatMemberName, getMemberInitials, memberAvatarProps } from './member-format';
export {
  type SharedView,
  findMatchingSharedViewIndexes,
  hasSharedViewNameConflict,
  normalizeSharedViewName,
  parseAllSharedViewsJSON,
} from './shared-views';
export { useCanChangeMemberViews, useMemberViews } from './hooks/use-member-views';
export { segmentPath } from './segments/segment-path';
export { LabelPicker } from './label-picker';
export { SegmentPicker } from './segments/prototype/versioned-segment-picker';
export { SegmentVersionMenu } from './segments/prototype/segment-version-menu';
export { setFakeDeletedSegment, useFakeDeletedSegment } from './segments/prototype/fake-states';
export { useIsFakeSegmentAutomation } from './segments/prototype/fake-automation-saves';
export * as segmentStatesKit from './segments/prototype/states-kit';
export { useSegmentSuggestions } from './segments/segment-suggestions';
