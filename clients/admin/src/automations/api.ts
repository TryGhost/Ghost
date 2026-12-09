/**
 * Public surface of the automations domain, consumed by the admin shell
 * (clients/admin/src/routes.tsx). Other consumers use only the exports below.
 */

// Lazy entries, not component re-exports: the shell mounts these behind
// `lazy:`, so static re-exports would pull the chunks into the shell bundle.
export const lazyAutomationsScreen = () => import('./automations');
export const lazyAutomationEditorScreen = () => import('./editor');
// PROTOTYPE ONLY (NY-1836): the segment UI states page. Don't merge.
export const lazySegmentStatesScreen = () => import('./prototype/segment-states');

export type { LabelAutomationMatch } from './hooks/use-label-automations';
export { useLabelAutomations } from './hooks/use-label-automations';
export { useSegmentAutomations } from './hooks/use-segment-automations';
export { LabelAutomationNames, LabelAutomationRows } from './components/label-automation-rows';
export { LARGE_LABEL_AUTOMATION_BATCH_SIZE } from './constants';
export { useLabelNameAutomations } from './hooks/use-label-name-automations';
export { useMemberLabelAutomations } from './hooks/use-member-label-automations';
