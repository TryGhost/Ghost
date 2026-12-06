/**
 * Tag that carries the Ghost email id on every newsletter message sent through Resend.
 * Resend echoes tags back in its webhook payloads, so this is how an event is joined to its
 * email record: the role Mailgun's `v:email-id` user variable plays.
 */
export const RESEND_EMAIL_ID_TAG = 'ghost-email-id';

/** Tag that carries `bulkEmail.resend.tag` from config, when set */
export const RESEND_CONFIG_TAG = 'ghost-tag';
