import type { LimitService } from '@tryghost/limit-service';
import { CUSTOM_NAMESPACE } from '@tryghost/metafield-types/identity';
import type { AvailabilityLimit, NamespaceRegistration } from '../metafields/namespaces';
import { GHOST } from '../metafields/parties';

/**
 * Custom fields: the publisher's own namespace on members, which Ghost owns, with its limits. Ghost
 * manages them and reads and writes every one, through the staff, integrations and code the Admin
 * API lets speak for it. Members get nothing from the namespace: each field stores what its member
 * may do, which the publisher sets per field. No other party is granted anything. A host can switch
 * them off, and how many a site can hold is Members' limit, the one every namespace on members has.
 */
export function customFields({
  limitService,
}: {
  limitService: Pick<LimitService, 'isDisabled' | 'errorIfWouldGoOverLimit'>;
}): NamespaceRegistration {
  return {
    namespace: CUSTOM_NAMESPACE,
    owner: GHOST,
    limits: [hostSwitch(limitService, 'limitCustomFields')],
    grants: [],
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
