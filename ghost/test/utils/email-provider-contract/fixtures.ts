import assert from 'node:assert/strict';
import errors from '@tryghost/errors';
import {
  EmailProviderError,
  type EmailProviderFailure,
} from '../../../core/server/lib/email-providers/errors';
import type { ProviderEmailEvent } from '../../../core/server/lib/email-providers/events';
import {
  LIST_UNSUBSCRIBE_REPLACEMENT_ID,
  type BatchEmail,
  type MessageBatch,
  type ReplacementDefinition,
  type SingleEmail,
} from '../../../core/server/lib/email-providers/sending';
import type { Delivery, ProviderHarness, PublishedEvent } from './index';

export const FAILURES: ReadonlyArray<EmailProviderFailure> = [
  'transient',
  'permanent',
  'outcome-unknown',
];

export type Member = {
  readonly email: string;
  readonly name: string;
  readonly uuid: string;
};

export const memberCalled = (name: string, index: number): Member => ({
  email: `member-${index}@example.com`,
  name,
  uuid: `7a1b8f0e-0000-4000-8000-${String(index).padStart(12, '0')}`,
});

export const ADA = memberCalled('Ada', 1);
export const GRACE = memberCalled('Grace', 2);
export const ALAN = memberCalled('Alan', 3);

export const manyMembers = (count: number): Member[] =>
  Array.from({ length: count }, (_, index) => memberCalled(`Member ${index}`, index + 100));

/** Untrusted text that breaks naive escaping, and how it must look in HTML */
export const MARKUP_NAME = `<b>"Tom" & 'Jerry'</b>`;
export const MARKUP_NAME_ESCAPED = '&lt;b&gt;&quot;Tom&quot; &amp; &#x27;Jerry&#x27;&lt;/b&gt;';
/** Untrusted text that breaks naive string replacement, or a second substitution pass */
export const REPLACEMENT_SYNTAX_NAME = 'Pat $& $1 %%{uuid}%% {{ g_uuid }}';
export const REPLACEMENT_SYNTAX_NAME_ESCAPED = 'Pat $&amp; $1 %%{uuid}%% {{ g_uuid }}';

export const unsubscribeUrl = (member: Member) =>
  `https://site.example.com/unsubscribe/?uuid=${member.uuid}&key=k-${member.uuid}&newsletter=n1`;

const definitions = (): ReadonlyArray<ReplacementDefinition> => [
  { id: 'name', token: /%%\{name\}%%/g },
  { id: 'uuid', token: /%%\{uuid\}%%/g, trusted: true },
  { id: LIST_UNSUBSCRIBE_REPLACEMENT_ID, token: /%%\{list_unsubscribe\}%%/g, trusted: true },
];

const values = (member: Member) =>
  new Map([
    ['name', member.name],
    ['uuid', member.uuid],
    [LIST_UNSUBSCRIBE_REPLACEMENT_ID, unsubscribeUrl(member)],
  ]);

const HTML =
  '<p>Hi %%{name}%%</p>' +
  '<p>Literal {{ title }} and {% if paid %} stay as written.</p>' +
  '<a href="%%{list_unsubscribe}%%">Unsubscribe</a><img src="https://site.example.com/r/%%{uuid}%%">';
const PLAINTEXT =
  'Hi %%{name}%%\n\nLiteral {{ title }} stays.\n\nUnsubscribe: %%{list_unsubscribe}%%';

/** The HTML a member receives; `escapedName` is the name as it must appear in HTML */
export const expectedHtml = (member: Member, escapedName = member.name) =>
  `<p>Hi ${escapedName}</p>` +
  '<p>Literal {{ title }} and {% if paid %} stay as written.</p>' +
  `<a href="${unsubscribeUrl(member)}">Unsubscribe</a><img src="https://site.example.com/r/${member.uuid}">`;

export const expectedText = (member: Member) =>
  `Hi ${member.name}\n\nLiteral {{ title }} stays.\n\nUnsubscribe: ${unsubscribeUrl(member)}`;

export const batchEmail = (
  recipients: ReadonlyArray<Member>,
  overrides: { emailId?: string | null; withListUnsubscribe?: boolean } = {},
): BatchEmail => {
  const replacementDefinitions = definitions().filter(
    ({ id }) => overrides.withListUnsubscribe !== false || id !== LIST_UNSUBSCRIBE_REPLACEMENT_ID,
  );
  return {
    from: 'Site <news@site.example.com>',
    replyTo: 'editor@site.example.com',
    subject: 'Weekly {{ news }}',
    html: overrides.withListUnsubscribe === false ? '<p>Hi %%{name}%%</p>' : HTML,
    plaintext: overrides.withListUnsubscribe === false ? 'Hi %%{name}%%' : PLAINTEXT,
    replacementDefinitions,
    emailId: overrides.emailId === undefined ? 'email-1' : overrides.emailId,
    recipients: recipients.map((member) => ({
      email: member.email,
      replacements: replacementDefinitions.map(({ id, token }) => {
        const value = values(member).get(id);
        assert.ok(value !== undefined);
        return { id, token, value };
      }),
    })),
  };
};

export const messageBatch = (
  recipients: ReadonlyArray<Member & { key?: string }>,
  { trackOpens = true }: { trackOpens?: boolean } = {},
): MessageBatch => ({
  stream: 'automations',
  from: 'Site <hello@site.example.com>',
  replyTo: null,
  subject: 'Welcome, %%{name}%%',
  html: HTML,
  plaintext: PLAINTEXT,
  replacementDefinitions: definitions(),
  trackOpens,
  recipients: recipients.map((member) => ({
    key: member.key ?? `step-${member.uuid}`,
    email: member.email,
    replacements: [...values(member)].map(([id, value]) => ({ id, value })),
  })),
});

export const singleEmail = (): SingleEmail => ({
  stream: 'gifts',
  to: 'friend@example.com',
  from: 'Site <gifts@site.example.com>',
  replyTo: 'support@site.example.com',
  subject: 'A gift for you',
  html: '<p>Redeem at https://site.example.com/gift/abc?x=1&amp;y=2. Not a token: %%{name}%% {{ name }}</p>',
  plaintext:
    'Redeem at https://site.example.com/gift/abc?x=1&y=2. Not a token: %%{name}%% {{ name }}',
});

export const deliveryTo = (harness: ProviderHarness, email: string): Delivery => {
  const delivery = harness.deliveries().find(({ to }) => to === email);
  assert.ok(delivery, `nothing was delivered to ${email}`);
  return delivery;
};

export const assertProviderError = (failure: EmailProviderFailure) => (err: unknown) => {
  assert.ok(
    err instanceof EmailProviderError,
    `expected an EmailProviderError, got ${String(err)}`,
  );
  assert.equal(err.failure, failure);
  return true;
};

export const isIncorrectUsage = (err: unknown) => err instanceof errors.IncorrectUsageError;

export const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000);

export const event = (
  index: number,
  overrides: Partial<PublishedEvent> & Pick<PublishedEvent, 'stream'>,
): PublishedEvent => ({
  id: `event-${index}`,
  type: 'delivered',
  recipientEmail: `member-${index}@example.com`,
  emailId: overrides.stream === 'newsletters' ? 'email-1' : undefined,
  providerId: `message-${index}@site.example.com`,
  timestamp: minutesAgo(50 - index),
  error: null,
  suppressed: false,
  ...overrides,
});

export const withoutStream = ({ stream: _stream, ...rest }: PublishedEvent): ProviderEmailEvent =>
  rest;
