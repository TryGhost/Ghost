import parityResponses from './fixtures/legacy-responses-normalized.json' with { type: 'json' };
import semver from 'semver';

/** One message of a notification, as the update-check service serves it. */
export interface UpdateCheckMessage {
  id: string;
  /** The semver range of Ghost versions the message is for. */
  version: string;
  content: string;
  top: boolean;
  dismissible: boolean;
  type: string;
  status?: string;
}

/** The body the update-check service answers a matching `GET /` with. */
export interface UpdateCheckNotification {
  /** The notification group, which Ghost matches against `notificationGroups` and `all`. */
  version: string;
  messages: UpdateCheckMessage[];
  created_at: string;
  custom: boolean;
  next_check: number | string;
}

/**
 * A notice the fake serves, built from the version Ghost sends without its pre-release part,
 * as the update check matches it: the running Ghost's version can't be faked, so ranges and
 * release versions follow it.
 */
export type UpdateCheckNotice = (ghostVersion: string) => UpdateCheckNotification;

export type NoticeRange = 'includes-running-version' | 'excludes-running-version';

interface ParityCase {
  name: string;
  status: number;
  body: unknown;
}

// Taken from the parity case rather than written by hand, so the shape matches what the service serves.
function parityBody(caseName: string): UpdateCheckNotification {
  const parityCase = (parityResponses as ParityCase[]).find(({ name }) => name === caseName);
  if (!parityCase || parityCase.status !== 200) {
    throw new Error(`No successful update-check parity case named "${caseName}"`);
  }
  return structuredClone(parityCase.body) as UpdateCheckNotification;
}

function rangeFor(ghostVersion: string, range: NoticeRange): string {
  return range === 'includes-running-version' ? `<=${ghostVersion}` : `>${ghostVersion}`;
}

// The service now serves critical notices as `error`, which Admin shows in red, where these
// advisories were `alert`. `content` replaces the advisory's own text when given.
function customNotice(caseName: string, range: NoticeRange, content?: string): UpdateCheckNotice {
  const body = parityBody(caseName);
  return (ghostVersion) => ({
    ...body,
    messages: body.messages.map((message) => ({
      ...message,
      type: 'error',
      content: content ?? message.content,
      version: rangeFor(ghostVersion, range),
    })),
  });
}

export const updateCheckNotices = {
  /** A critical notice that can't be dismissed, shaped like the 6.19 advisory, in the current copy. */
  criticalAlert: (range: NoticeRange = 'includes-running-version') =>
    customNotice(
      'GET root with 0.11.0',
      range,
      '<strong>Critical security update available:</strong> update Ghost as soon as possible using ' +
        '<a href="https://docs.ghost.org/update">Ghost-CLI</a> or ' +
        '<a href="https://docs.ghost.org/install/docker#updating-ghost">Docker</a>. ' +
        'See the <a href="https://github.com/TryGhost/Ghost/security/advisories">security advisories</a> for details.',
    ),

  /** The 6.36 security advisory: a dismissible notice whose content was written as an email. */
  dismissibleAlert: (range: NoticeRange = 'includes-running-version') =>
    customNotice('GET root with 6.18.0', range),

  /** A release notice for the minor after the running version. */
  release: (): UpdateCheckNotice => {
    const body = parityBody('GET root default');
    return (ghostVersion) => {
      const released = semver.inc(ghostVersion, 'minor');
      if (!released) {
        throw new Error(`Ghost sent an invalid version: ${ghostVersion}`);
      }
      return {
        ...body,
        version: released,
        messages: body.messages.map((message) => ({
          ...message,
          version: `^${semver.major(released)}`,
          content: message.content.replaceAll(body.version, released),
        })),
      };
    };
  },
};
