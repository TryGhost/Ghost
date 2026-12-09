import type { LimitService } from '@tryghost/limit-service';
import { CUSTOM_NAMESPACE } from '@tryghost/metafield-types/identity';
import type { AvailabilityLimit, NamespaceRegistration } from '../metafields/namespaces';

/**
 * Custom fields: the publisher's own namespace on members, with its limits. Staff and integrations
 * that may manage custom fields manage them, and those that may see or change members read and
 * write every one. Members see the namespace but no field until the publisher opens it to them. A
 * host can switch them off, and how many a site can hold is Members' limit, the one every
 * namespace on members has.
 */
export function customFields({
  limitService,
}: {
  limitService: Pick<LimitService, 'isDisabled' | 'errorIfWouldGoOverLimit'>;
}): NamespaceRegistration {
  return {
    namespace: CUSTOM_NAMESPACE,
    limits: [hostSwitch(limitService, 'limitCustomFields')],
    policy: [
      { holds: 'member_custom_field:edit', level: 'manage' },
      { holds: 'member:browse', level: 'read' },
      { holds: 'member:add', level: 'read' },
      { holds: 'member_metafield:read', level: 'read' },
    ],
    fieldDefaults: [
      { holds: 'member_custom_field:edit', level: 'write' },
      { holds: 'member:edit', level: 'write' },
      { holds: 'member:add', level: 'write' },
      { holds: 'member:browse', level: 'read' },
    ],
  };
}

/**
 * A host limit that switches a feature off. The limit service is asked each time, as a host's
 * limits can change while Ghost runs, and its error carries the host's own words.
 */
function hostSwitch(
  limitService: Pick<LimitService, 'isDisabled' | 'errorIfWouldGoOverLimit'>,
  name: string,
): AvailabilityLimit {
  return {
    kind: 'availability',
    isAvailable: () => limitService.isDisabled(name) !== true,
    refuse: () => limitService.errorIfWouldGoOverLimit(name),
  };
}
