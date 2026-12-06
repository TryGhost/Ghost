import momentTimezone from 'moment-timezone';

/**
 * @deprecated Compatibility export for existing date logic. It is Ghost's own
 * Moment Timezone instance, which Ghost configures at startup, so it stays with
 * the application. Use `#support/time` for new date and time code.
 */
export const moment = momentTimezone;
