import moment, { type Moment } from 'moment-timezone';

// Tier access lasts through its expiry date in UTC. Only dates before this cutoff have expired.
export const getMemberTierExpiryCutoff = (now: Readonly<Date>) => moment.utc(now).startOf('day');

export const hasMemberTierAccess = (expiryAt: Date | string | null, cutoff: Moment): boolean =>
  expiryAt === null || moment.utc(expiryAt).isSameOrAfter(cutoff);
