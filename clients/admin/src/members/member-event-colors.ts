// Each kind of event gets a color pair from Shade's event tokens.
// Written out in full so Tailwind can see the classes. Anything not listed, like
// profile changes and logins, stays neutral.
const EMAIL_TONE = 'bg-event-email-surface [&_svg]:text-event-email-icon';
const GAIN_TONE = 'bg-event-gain-surface [&_svg]:text-event-gain-icon';
const LOSS_TONE = 'bg-event-loss-surface [&_svg]:text-event-loss-icon';
const WARNING_TONE = 'bg-event-warning-surface [&_svg]:text-event-warning-icon';
const ENGAGEMENT_TONE = 'bg-event-engagement-surface [&_svg]:text-event-engagement-icon';
const GIFT_TONE = 'bg-event-gift-surface [&_svg]:text-event-gift-icon';

const EVENT_TONES: Partial<Record<string, string>> = {
  'event-received-email': EMAIL_TONE,
  'event-opened-email': EMAIL_TONE,
  'event-sent-email': EMAIL_TONE,
  'event-signed-up': GAIN_TONE,
  'event-subscribed-to-email': GAIN_TONE,
  'event-subscriptions': GAIN_TONE,
  'event-unsubscribed-from-email': LOSS_TONE,
  'event-canceled-subscription': LOSS_TONE,
  'event-email-delivery-failed': LOSS_TONE,
  'event-email-delivery-spam': WARNING_TONE,
  'event-comment': ENGAGEMENT_TONE,
  'event-click': ENGAGEMENT_TONE,
  'event-more-like-this': ENGAGEMENT_TONE,
  'event-less-like-this': ENGAGEMENT_TONE,
  'event-gift': GIFT_TONE,
};

export function memberEventColorClassName(iconName: string): string | undefined {
  return EVENT_TONES[iconName];
}
