import moment from 'moment-timezone';

// Tier access lasts through its expiry date in UTC. Only dates before this cutoff have expired.
export function getMemberTierExpiryCutoff() {
  return moment.utc().startOf('day');
}
