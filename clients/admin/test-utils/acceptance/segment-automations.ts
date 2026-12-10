import type { Automation } from '@tryghost/test-data';
import { fakeAutomations } from './resources';
import { segmentsResponse } from './shared-views';
import { fakeAdminEndpoint } from './worker';

/** Declares segment-trigger details alongside the browse summaries, naming each segment. */
export function fakeSegmentAutomations(references: { automation: Automation; segment: string }[]) {
  fakeAutomations(references.map(({ automation }) => automation));
  for (const { automation, segment } of references) {
    fakeAdminEndpoint('GET', `/automations/${automation.id}/`, () => {
      const segmentId = segmentsResponse().segments.find(({ name }) => name === segment)?.id;
      return {
        automations: [
          {
            ...automation,
            trigger_rules: [{ trigger_type: 'segment_entered', segment_id: segmentId }],
          },
        ],
      };
    });
  }
}
