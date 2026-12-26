import moment from 'moment-timezone';

// Compare calendar days in the publication timezone. Moment's relative
// formatter switches to "a day ago" after 22 hours, before midnight.
export function formatListDate(
  time: string | null | undefined,
  { timezone = 'etc/UTC', now }: { timezone?: string; now?: Date } = {},
): string {
  if (!time) {
    return '';
  }
  const target = moment.tz(time, timezone);
  const reference = moment.tz(now ?? moment.utc(), timezone);
  if (!target.isValid()) {
    return '';
  }
  if (target.isSame(reference, 'day') && !target.isAfter(reference)) {
    const minutes = reference.diff(target, 'minutes');
    if (minutes <= 0) {
      return 'Just now';
    }
    const hours = Math.floor(minutes / 60);
    return hours
      ? `${hours} hour${hours === 1 ? '' : 's'} ago`
      : `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  }
  return target.isSame(reference.clone().subtract(1, 'day'), 'day')
    ? 'Yesterday'
    : target.format('DD MMM YYYY');
}
